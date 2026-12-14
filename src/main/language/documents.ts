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
}

/**
 * The text of every open document, as the server has it. vtsls dies on a change without a
 * range (`Debug Failure. Bad line number`), but the UI sends the whole text for short files.
 * With the old text at hand, such a change can be said as a replacement of everything.
 */
export class DocumentMirror {
  private readonly open = new Map<string, Open>()

  didOpen(uri: string, text: string): void {
    this.open.set(keyOf(uri), { uri, text })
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
      const range = change.range ?? { start: { line: 0, character: 0 }, end: endOf(document.text) }
      document.text = replaceRange(document.text, range, change.text)
      return { range, text: change.text }
    })
  }

  /** The URI as the UI wrote it for a URI as a server wrote it; unknown ones stay as they are. */
  uiUri(serverUri: string): string {
    return this.open.get(keyOf(serverUri))?.uri ?? serverUri
  }
}
