/**
 * Completion from a language server, in place of the library's own source. The library asks the
 * server once, takes the replace range of the first item for all, never asks for the details of
 * an item and does not apply the edits that make an auto-import work: the server adds them only
 * when the item is resolved.
 */
import {
  autocompletion,
  insertCompletionText,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete'
import { LSPPlugin, type LSPClientExtension } from '@codemirror/lsp-client'
import type { Extension, Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import {
  isRange,
  type CompletionItem,
  type CompletionList,
  type Position,
  type Range,
  type TextEdit,
} from './types'

const kindToType: Record<number, string> = {
  1: 'text',
  2: 'method',
  3: 'function',
  4: 'class',
  5: 'property',
  6: 'variable',
  7: 'class',
  8: 'interface',
  9: 'namespace',
  10: 'property',
  11: 'keyword',
  12: 'constant',
  13: 'constant',
  14: 'keyword',
  16: 'constant',
  20: 'constant',
  21: 'constant',
  22: 'class',
  25: 'type',
}

/** The server's snippet syntax in the editor's: no backslash escapes, and `${1}` for `$1`. */
const lspToSnippet = (text: string): string =>
  text.replace(/\\([$}\\])|\$(\d+)/g, (_match, escaped?: string, field?: string) =>
    escaped ?? `\${${field ?? ''}}`,
  )

const snippetFormat = 2
const requestCancelled = -32800

/** A range as offsets of the document that the request was made on. */
interface Span {
  from: number
  to: number
}

/** What is known about an item: the answer of `completionItem/resolve`, as soon as it is there. */
interface Resolution {
  promise: Promise<CompletionItem>
  value: CompletionItem | null
}

/** Characters that a typed prefix may have besides the name itself, such as the dot of `.name`. */
function validForOf(items: readonly CompletionItem[]): RegExp {
  const step = Math.max(1, Math.ceil(items.length / 50))
  const prefixes = new Set<string>()
  for (let index = 0; index < items.length; index += step) {
    const item = items[index]
    const text = item?.textEdit?.newText || item?.textEditText || item?.insertText || item?.label || ''
    if (!/^[\w$]/.test(text)) prefixes.add(/^[^\w$]*/.exec(text)?.[0] ?? '')
  }
  if (prefixes.size === 0) return /^[\w$]*$/
  const escaped = [...prefixes].map((prefix) => prefix.replace(/[^\w\s]/g, '\\$&'))
  return new RegExp(`^(?:${escaped.join('|')})?[\\w$]*$`)
}

function spanOf(doc: Text, { start, end }: Range): Span {
  const offset = ({ line, character }: Position): number => {
    const found = doc.line(Math.min(Math.max(line + 1, 1), doc.lines))
    return found.from + Math.min(Math.max(character, 0), found.length)
  }
  return { from: offset(start), to: offset(end) }
}

/** The range that an item replaces, if it says so. */
function rangeOfItem(item: CompletionItem, defaults: CompletionList['itemDefaults']): Range | null {
  const { textEdit } = item
  if (textEdit) return 'range' in textEdit ? textEdit.range : textEdit.insert
  const fallback = defaults?.editRange
  if (!fallback) return null
  return isRange(fallback) ? fallback : fallback.insert
}

/**
 * Edits of an item that are done together with the text: those that end before it. A server
 * adds an import at the top of the file; an edit that touches the word itself would clash.
 * Positions are those of the document at the time of the request, which is also what the text
 * before the word still is.
 */
function extraEditsOf(
  edits: readonly TextEdit[] | undefined,
  requestDoc: Text,
  current: Text,
  start: number,
): { from: number; to: number; insert: string }[] {
  if (!edits || edits.length === 0) return []
  // The text before the word must be what the server saw, or its positions mean something else.
  if (requestDoc.sliceString(0, start) !== current.sliceString(0, start)) return []
  return edits
    .map((edit) => ({ ...spanOf(requestDoc, edit.range), insert: edit.newText }))
    .filter(({ to }) => to <= start)
}

function completionSource(): CompletionSource {
  const resolutions = new WeakMap<CompletionItem, Resolution>()

  function resolve(plugin: LSPPlugin, item: CompletionItem): Resolution {
    const known = resolutions.get(item)
    if (known) return known
    const resolution: Resolution = { promise: Promise.resolve(item), value: null }
    if (plugin.client.serverCapabilities?.completionProvider?.resolveProvider) {
      resolution.promise = plugin.client
        .request<CompletionItem, CompletionItem | null>('completionItem/resolve', item)
        .then((resolved) => resolved ?? item)
        .catch(() => item)
    }
    void resolution.promise.then((value) => {
      resolution.value = value
    })
    resolutions.set(item, resolution)
    return resolution
  }

  function describe(plugin: LSPPlugin, item: CompletionItem): Promise<Node | null> {
    return resolve(plugin, item).promise.then((resolved) => {
      if (!resolved.detail && !resolved.documentation) return null
      const element = document.createElement('div')
      element.className = 'cm-lsp-documentation cm-lsp-completion-documentation'
      if (resolved.detail) {
        const detail = document.createElement('pre')
        detail.className = 'cm-lsp-detail'
        detail.textContent = resolved.detail
        element.append(detail)
      }
      if (resolved.documentation) {
        const body = document.createElement('div')
        // Sanitized by `sanitizeHTML` of the client.
        body.innerHTML = plugin.docToHTML(resolved.documentation)
        element.append(body)
      }
      return element
    })
  }

  function accept(
    view: EditorView,
    plugin: LSPPlugin,
    item: CompletionItem,
    where: { requestDoc: Text; item: Span; result: Span },
    from: number,
    to: number,
  ): void {
    // The word may have grown while the list was open: both ends move with what was typed.
    const start = from + (where.item.from - where.result.from)
    const end = to + (where.item.to - where.result.to)
    const text = item.textEdit?.newText ?? item.textEditText ?? item.insertText ?? item.label
    const resolution = resolve(plugin, item)
    const asSnippet = item.insertTextFormat === snippetFormat
    const withEdits = (edits: readonly TextEdit[] | undefined) =>
      extraEditsOf(edits, where.requestDoc, view.state.doc, start)

    const known = item.additionalTextEdits ?? resolution.value?.additionalTextEdits
    if (known && !asSnippet) {
      // Everything is at hand: the text and the import are one step of the history.
      view.dispatch(insertCompletionText(view.state, text, start, end), {
        changes: withEdits(known),
      })
      return
    }
    if (asSnippet) snippet(lspToSnippet(text))(view, null, start, end)
    else view.dispatch(insertCompletionText(view.state, text, start, end))
    if (known) {
      view.dispatch({ changes: withEdits(known), userEvent: 'input.complete' })
      return
    }
    // The server adds the edits only when asked for the item. Typing goes on meanwhile.
    void resolution.promise.then(({ additionalTextEdits }) => {
      if (!additionalTextEdits || !view.dom.isConnected) return
      view.dispatch({ changes: withEdits(additionalTextEdits), userEvent: 'input.complete' })
    })
  }

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const plugin = context.view && LSPPlugin.get(context.view)
    if (!plugin) return null
    const { client } = plugin
    if (client.serverCapabilities && !client.serverCapabilities.completionProvider) return null

    const character = context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos)
    const triggers = client.serverCapabilities?.completionProvider?.triggerCharacters ?? []
    const byCharacter = triggers.includes(character)
    const word = context.matchBefore(/[\w$]*/)
    if (!context.explicit && !byCharacter && (!word || word.from === word.to)) return null

    const params = {
      textDocument: { uri: plugin.uri },
      position: plugin.toPosition(context.pos),
      context: byCharacter
        ? { triggerKind: 2, triggerCharacter: character }
        : { triggerKind: 1 },
    }
    client.sync()
    context.addEventListener('abort', () => client.cancelRequest(params))
    let answer: CompletionItem[] | CompletionList | null
    try {
      answer = await client.request<typeof params, CompletionItem[] | CompletionList | null>(
        'textDocument/completion',
        params,
      )
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === requestCancelled) {
        return null
      }
      throw error
    }
    if (!answer || context.aborted) return null

    const list: CompletionList = Array.isArray(answer) ? { isIncomplete: false, items: answer } : answer
    const requestDoc = context.state.doc
    const first = list.items[0]
    const firstRange = first ? rangeOfItem(first, list.itemDefaults) : null
    const result: Span = firstRange
      ? spanOf(requestDoc, firstRange)
      : (context.state.wordAt(context.pos) ?? { from: context.pos, to: context.pos })

    const options = list.items.map((item): Completion => {
      const range = rangeOfItem(item, list.itemDefaults)
      const where = { requestDoc, item: range ? spanOf(requestDoc, range) : result, result }
      const { labelDetails } = item
      const module = `${labelDetails?.detail ?? ''}${labelDetails?.description ?? ''}`
      const option: Completion = {
        label: item.filterText ?? item.label,
        displayLabel: item.label,
        type: item.kind === undefined ? undefined : kindToType[item.kind],
        apply: (view, _completion, from, to) => accept(view, plugin, item, where, from, to),
        info: () => describe(plugin, item),
      }
      if (module) option.detail = module
      if (item.sortText) option.sortText = item.sortText
      if (item.commitCharacters && item.commitCharacters !== list.itemDefaults?.commitCharacters) {
        option.commitCharacters = item.commitCharacters
      }
      return option
    })

    return {
      from: result.from,
      to: result.to,
      options,
      commitCharacters: list.itemDefaults?.commitCharacters,
      validFor: list.isIncomplete ? undefined : validForOf(list.items),
    }
  }
}

/**
 * The completion list, for the state of every file. It asks the server of the file, so for a
 * file that has none it never has anything to show. It is not part of what a server adds to a
 * file (`languageSupport`) because that comes and goes: CodeMirror's completion keeps timers
 * that run after it is taken out of the state, and then fail on the missing field.
 */
export const completionList: Extension = autocompletion({ override: [completionSource()] })

/** What the completion needs of the server: the details and imports it offers. */
export const serverCompletions = (): LSPClientExtension => ({
  clientCapabilities: {
    textDocument: {
      completion: {
        completionItem: {
          resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
          labelDetailsSupport: true,
        },
      },
    },
  },
})
