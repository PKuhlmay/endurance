/**
 * The parts of the Language Server Protocol that the code features read. Written out here, as
 * far as they are used, because the UI has no direct dependency on the protocol package.
 * Positions count lines from 0 and characters in UTF-16 units, which is how the editor counts.
 */

export interface Position {
  line: number
  character: number
}

export interface Range {
  start: Position
  end: Position
}

export interface TextEdit {
  range: Range
  newText: string
}

export interface Location {
  uri: string
  range: Range
}

export interface LocationLink {
  originSelectionRange?: Range
  targetUri: string
  targetRange: Range
  targetSelectionRange: Range
}

export interface MarkupContent {
  kind: 'plaintext' | 'markdown'
  value: string
}

/** Where a completion goes: one range, or one for inserting and one for replacing. */
export interface InsertReplaceEdit {
  newText: string
  insert: Range
  replace: Range
}

export interface CompletionItem {
  label: string
  labelDetails?: { detail?: string; description?: string }
  /** The number of `CompletionItemKind`. */
  kind?: number
  detail?: string
  documentation?: string | MarkupContent
  sortText?: string
  filterText?: string
  insertText?: string
  /** 1 is plain text, 2 a snippet. */
  insertTextFormat?: number
  textEdit?: TextEdit | InsertReplaceEdit
  textEditText?: string
  additionalTextEdits?: TextEdit[]
  commitCharacters?: string[]
  data?: unknown
}

export interface CompletionList {
  isIncomplete: boolean
  itemDefaults?: {
    commitCharacters?: string[]
    editRange?: Range | { insert: Range; replace: Range }
    insertTextFormat?: number
  }
  items: CompletionItem[]
}

/** The edits of a file as `changes` (by URI) or as `documentChanges` (a list, may hold file operations). */
export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: (
    | { textDocument: { uri: string }; edits: TextEdit[] }
    | { kind: 'create' | 'rename' | 'delete' }
  )[]
}

export const isRange = (value: Range | { insert: Range; replace: Range }): value is Range =>
  'start' in value
