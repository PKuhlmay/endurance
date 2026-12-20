import { fileURLToPath, pathToFileURL } from 'node:url'
import { fileUri, isWindowsPath, pathKey, pathOfFileUri } from '../../shared/paths'

export interface Position {
  line: number
  character: number
}

export interface Range {
  start: Position
  end: Position
}

export interface ContentChange {
  range?: Range
  text: string
}

/** The path of a URI with a drive or a share; null for every other URI. */
function windowsPathOf(uri: string): string | null {
  const path = pathOfFileUri(uri)
  return path !== null && isWindowsPath(path) ? path : null
}

/**
 * Servers percent-encode a file URI differently than the UI does (`@`, `+`, `[` ...), and the
 * UI compares URIs as strings. This is the form that two spellings of one file share.
 */
export function canonicalUri(uri: string): string {
  if (!uri.startsWith('file:')) return uri
  // VS Code's servers write a drive as "c%3A", the UI as "C:" (IDE-117).
  const windowsPath = windowsPathOf(uri)
  if (windowsPath !== null) return fileUri(windowsPath)
  try {
    return pathToFileURL(fileURLToPath(uri)).href
  } catch {
    return uri
  }
}

/** Start offset of every line, with the line breaks of the LSP: "\n", "\r\n" and "\r". */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '\r' && text[index + 1] === '\n') index++
    if (char === '\n' || char === '\r') starts.push(index + 1)
  }
  return starts
}

/** The offset of a position, which is clamped into the text as the LSP asks. */
function offsetOf(text: string, starts: number[], { line, character }: Position): number {
  if (line >= starts.length) return text.length
  const start = starts[line] ?? 0
  let end = starts[line + 1] ?? text.length
  // The line ends before its own line break.
  if (end > start && starts[line + 1] !== undefined) {
    end -= text[end - 1] === '\n' && text[end - 2] === '\r' ? 2 : 1
  }
  return Math.min(start + character, end)
}

/** The position behind the last character. */
export function endOf(text: string): Position {
  const starts = lineStarts(text)
  return { line: starts.length - 1, character: text.length - (starts.at(-1) ?? 0) }
}

/** The text with the range replaced. */
export function replaceRange(text: string, range: Range, replacement: string): string {
  const starts = lineStarts(text)
  const from = offsetOf(text, starts, range.start)
  const to = Math.max(from, offsetOf(text, starts, range.end))
  return text.slice(0, from) + replacement + text.slice(to)
}

/** What the spellings of one file share; on Windows the case does not count either. */
function keyOf(uri: string): string {
  const windowsPath = windowsPathOf(uri)
  return windowsPath === null ? canonicalUri(uri) : pathKey(windowsPath)
}

interface Open {
  /** The URI as the UI spelled it. */
  uri: string
  text: string
  /** `lineStarts(text)`, worked out when the first change comes and kept up with the changes. */
  starts: number[] | null
}

/** The index of the line that holds `offset`: the last start that is not behind it. */
function lineAt(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if ((starts[middle] ?? 0) <= offset) low = middle
    else high = middle - 1
  }
  return low
}

/**
 * Replaces `text` from `from` to `to`, and brings `starts` up to date by looking at the lines
 * around the change again, not at the whole text (IDE-182: "replace all" is a thousand of these
 * in one message). The lines looked at again begin with the one that holds the character before
 * the change, and end with the one that holds its end: a break of two characters ("\r\n") that is
 * cut or made by the change lies inside them.
 */
function replaceAt(document: Open, starts: number[], from: number, to: number, replacement: string): void {
  const { text } = document
  const first = lineAt(starts, Math.max(0, from - 1))
  const last = lineAt(starts, to)
  const windowStart = starts[first] ?? 0
  const nextLine = starts[last + 1]
  const oldEnd = nextLine ?? text.length
  const window = text.slice(windowStart, from) + replacement + text.slice(to, oldEnd)
  const found = lineStarts(window).map((offset) => offset + windowStart)
  // The window ends where the next line begins, which the tail has: not twice.
  if (nextLine !== undefined) found.pop()
  const shift = replacement.length - (to - from)
  document.starts = starts
    .slice(0, first)
    .concat(
      found,
      starts.slice(last + 1).map((start) => start + shift),
    )
  document.text = text.slice(0, from) + replacement + text.slice(to)
}

/**
 * The text of every open document, as the server has it. vtsls dies on a change without a
 * range (`Debug Failure. Bad line number`), but the UI sends the whole text for short files.
 * With the old text at hand, such a change can be said as a replacement of everything.
 */
export class DocumentMirror {
  private readonly open = new Map<string, Open>()

  didOpen(uri: string, text: string): void {
    this.open.set(keyOf(uri), { uri, text, starts: null })
  }

  isOpen(uri: string): boolean {
    return this.open.has(keyOf(uri))
  }

  didClose(uri: string): void {
    this.open.delete(keyOf(uri))
  }

  /** Applies the changes, and returns them as the ones to send: every one with a range. */
  didChange(uri: string, changes: ContentChange[]): ContentChange[] {
    const document = this.open.get(keyOf(uri))
    if (!document) return changes.filter((change) => change.range !== undefined)
    return changes.map((change) => {
      const starts = (document.starts ??= lineStarts(document.text))
      const range = change.range ?? {
        start: { line: 0, character: 0 },
        end: { line: starts.length - 1, character: document.text.length - (starts.at(-1) ?? 0) },
      }
      const from = offsetOf(document.text, starts, range.start)
      const to = Math.max(from, offsetOf(document.text, starts, range.end))
      replaceAt(document, starts, from, to, change.text)
      return { range, text: change.text }
    })
  }

  /** The URI as the UI wrote it for a URI as a server wrote it; unknown ones stay as they are. */
  uiUri(serverUri: string): string {
    return this.open.get(keyOf(serverUri))?.uri ?? serverUri
  }
}
