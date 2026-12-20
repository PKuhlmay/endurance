/**
 * How the answers of the TypeScript server and the Vue server become one answer for a `.vue`
 * file. Pure functions on JSON values; the hub asks, these combine.
 */
import { t } from '../i18n'
import { canonicalUri } from './documents'

type Json = Record<string, unknown>

interface Position {
  line: number
  character: number
}

interface Range {
  start: Position
  end: Position
}

interface Location {
  uri: string
  range: Range
}

interface LocationLink {
  originSelectionRange?: Range
  targetUri: string
  targetRange: Range
  targetSelectionRange: Range
}

interface TextEdit {
  range: Range
  newText: string
}

export interface CompletionItem extends Json {
  label: string
  insertTextFormat?: number
  insertTextMode?: number
  commitCharacters?: string[]
  textEdit?: unknown
  textEditText?: string
  insertText?: string
  data?: unknown
}

interface ItemDefaults {
  commitCharacters?: string[]
  editRange?: Range | { insert: Range; replace: Range }
  insertTextFormat?: number
  insertTextMode?: number
  data?: unknown
}

interface CompletionList {
  isIncomplete: boolean
  itemDefaults?: ItemDefaults
  items: CompletionItem[]
}

export const serverTagKey = 'enduranceServer'

/** What the hub puts around the `data` of an item that the Vue server must resolve itself. */
export interface TaggedData {
  [serverTagKey]: 'vue'
  data: unknown
}

export const isTaggedData = (value: unknown): value is TaggedData =>
  typeof value === 'object' &&
  value !== null &&
  (value as Json)[serverTagKey] === 'vue' &&
  'data' in value

/**
 * One list of items from the answers. The defaults of a list apply to its items only, so they
 * are written into the items before the lists are put together. Items of `tag` get their `data`
 * wrapped, so that `completionItem/resolve` finds its way back to the server that made them.
 */
export function mergeCompletion(
  answers: readonly { answer: unknown; tag: boolean }[],
): CompletionList {
  const items: CompletionItem[] = []
  let isIncomplete = false
  for (const { answer, tag } of answers) {
    if (!answer) continue
    const list: CompletionList = Array.isArray(answer)
      ? { isIncomplete: false, items: answer as CompletionItem[] }
      : (answer as CompletionList)
    isIncomplete ||= list.isIncomplete === true
    const defaults = list.itemDefaults
    for (const item of list.items) {
      const merged: CompletionItem = { ...item }
      const format = item.insertTextFormat ?? defaults?.insertTextFormat
      if (format !== undefined) merged.insertTextFormat = format
      const mode = item.insertTextMode ?? defaults?.insertTextMode
      if (mode !== undefined) merged.insertTextMode = mode
      const commit = item.commitCharacters ?? defaults?.commitCharacters
      if (commit !== undefined) merged.commitCharacters = commit
      const editRange = defaults?.editRange
      if (item.textEdit === undefined && editRange !== undefined) {
        merged.textEdit = {
          range: 'insert' in editRange ? editRange.insert : editRange,
          newText: item.textEditText ?? item.insertText ?? item.label,
        }
        delete merged.textEditText
      }
      const data = item.data ?? defaults?.data
      if (tag) merged.data = { [serverTagKey]: 'vue', data } satisfies TaggedData
      else if (data !== undefined) merged.data = data
      items.push(merged)
    }
  }
  return { isIncomplete, items }
}

const isLink = (entry: Location | LocationLink): entry is LocationLink => 'targetUri' in entry

/**
 * The places of a definition, once each. Links stay links if every answer is one (the editor
 * wants the range of the name), otherwise all become locations of the name.
 */
export function mergeLocations(
  answers: readonly unknown[],
): (Location | LocationLink)[] | null {
  const entries = answers.flatMap((answer): (Location | LocationLink)[] => {
    if (!answer) return []
    return Array.isArray(answer)
      ? (answer as (Location | LocationLink)[])
      : [answer as Location | LocationLink]
  })
  if (entries.length === 0) return null
  const onlyLinks = entries.every(isLink)
  const unique = new Map<string, Location | LocationLink>()
  for (const entry of entries) {
    if (onlyLinks && isLink(entry)) {
      const link = { ...entry, targetUri: canonicalUri(entry.targetUri) }
      unique.set(JSON.stringify([link.targetUri, link.targetSelectionRange]), link)
    } else {
      const location: Location = isLink(entry)
        ? { uri: canonicalUri(entry.targetUri), range: entry.targetSelectionRange }
        : { uri: canonicalUri(entry.uri), range: entry.range }
      unique.set(JSON.stringify(location), location)
    }
  }
  return [...unique.values()]
}

interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | { kind: string })[]
}

/**
 * The edits of all answers as one `changes`, without doubles. Throws if an answer wants a file
 * operation, or if a library file would change: one position in a template also maps to a
 * helper in `node_modules`, and a rename that touches it must not run.
 */
export function mergeRename(answers: readonly unknown[]): { changes: Record<string, TextEdit[]> } | null {
  const merged = new Map<string, Map<string, TextEdit>>()
  const add = (uri: string, edits: TextEdit[]): void => {
    const key = canonicalUri(uri)
    const target = merged.get(key) ?? new Map<string, TextEdit>()
    for (const edit of edits) target.set(JSON.stringify(edit), edit)
    merged.set(key, target)
  }
  for (const answer of answers as (WorkspaceEdit | null)[]) {
    for (const [uri, edits] of Object.entries(answer?.changes ?? {})) add(uri, edits)
    for (const change of answer?.documentChanges ?? []) {
      if (!('textDocument' in change)) {
        throw new Error('File operations in a rename are not supported')
      }
      add(change.textDocument.uri, change.edits)
    }
  }
  if (merged.size === 0) return null
  if ([...merged.keys()].some((uri) => uri.includes('/node_modules/'))) {
    // The error travels in a JSON-RPC response, so it is the words in the language active now.
    throw new Error(t('language.rename.nodeModules'))
  }
  return {
    changes: Object.fromEntries([...merged].map(([uri, edits]) => [uri, [...edits.values()]])),
  }
}

type MarkedString = string | { language: string; value: string }

const markdownOf = (contents: unknown): string => {
  if (typeof contents === 'string') return contents
  if (Array.isArray(contents)) return (contents as MarkedString[]).map(markdownOf).join('\n\n')
  const { language, value } = contents as { language?: string; value: string }
  return language === undefined ? value : `\`\`\`${language}\n${value}\n\`\`\``
}

/** The info of both servers one below the other, or the one that there is. */
export function mergeHover(answers: readonly unknown[]): Json | null {
  const found = answers.filter((answer): answer is Json => Boolean(answer))
  if (found.length < 2) return found[0] ?? null
  const parts = new Set(found.map((hover) => markdownOf(hover['contents']).trim()).filter(Boolean))
  if (parts.size === 0) return found[0] ?? null
  return {
    ...found[0],
    contents: { kind: 'markdown', value: [...parts].join('\n\n---\n\n') },
  }
}

/** The places of a reference list, once each. */
export function mergeReferences(answers: readonly unknown[]): Location[] | null {
  const found = answers.flatMap((answer) => (answer ? (answer as Location[]) : []))
  if (found.length === 0) return null
  const unique = new Map<string, Location>()
  for (const entry of found) {
    const location = { uri: canonicalUri(entry.uri), range: entry.range }
    unique.set(JSON.stringify(location), location)
  }
  return [...unique.values()]
}

/** The first answer that is not empty. */
export const firstAnswer = (answers: readonly unknown[]): unknown =>
  answers.find((answer) => answer !== null && answer !== undefined) ?? null

/** The diagnostics of both servers for one file, in a fixed order. */
export function mergeDiagnostics(perServer: Partial<Record<'typescript' | 'vue', unknown[]>>): unknown[] {
  return [...(perServer.typescript ?? []), ...(perServer.vue ?? [])]
}
