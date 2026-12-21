import { t } from '../i18n'

/** CodeMirror's own phrase (its English text) and where its text in the active language is. */
const phrases: Record<string, () => string> = {
  // Search panel
  Find: () => t('editor.phrase.find'),
  Replace: () => t('editor.phrase.replaceWith'),
  next: () => t('editor.phrase.next'),
  previous: () => t('editor.phrase.previous'),
  all: () => t('editor.phrase.all'),
  'match case': () => t('editor.phrase.matchCase'),
  regexp: () => t('editor.phrase.regexp'),
  'by word': () => t('editor.phrase.byWord'),
  replace: () => t('editor.phrase.replace'),
  'replace all': () => t('editor.phrase.replaceAll'),
  close: () => t('editor.phrase.close'),
  'current match': () => t('editor.phrase.currentMatch'),
  'on line': () => t('editor.phrase.onLine'),
  'replaced $ matches': () => t('editor.phrase.replacedMatches'),
  'replaced match on line $': () => t('editor.phrase.replacedMatchOnLine'),
  // Go to line
  'Go to line': () => t('editor.phrase.goToLine'),
  go: () => t('editor.phrase.go'),
  // Other
  'Control character': () => t('editor.phrase.controlCharacter'),
  'Selection deleted': () => t('editor.phrase.selectionDeleted'),
  // The list of suggestions, the panel of problems and the box that renames (IDE-176)
  Completions: () => t('editor.phrase.completions'),
  Diagnostics: () => t('editor.phrase.diagnostics'),
  'No diagnostics': () => t('editor.phrase.noDiagnostics'),
  'New name': () => t('editor.phrase.newName'),
  rename: () => t('editor.phrase.rename'),
  'Reference list': () => t('editor.phrase.referenceList'),
  // Folding
  'Folded lines': () => t('editor.phrase.foldedLines'),
  'Unfolded lines': () => t('editor.phrase.unfoldedLines'),
  to: () => t('editor.phrase.to'),
  'folded code': () => t('editor.phrase.foldedCode'),
  unfold: () => t('editor.phrase.unfold'),
  'Fold line': () => t('editor.phrase.foldLine'),
  'Unfold line': () => t('editor.phrase.unfoldLine'),
  // What the language client says when a request fails; the reason follows after a colon
  'Formatting request failed': () => t('editor.phrase.formatFailed'),
  'Rename request failed': () => t('editor.phrase.renameFailed'),
  'Signature request failed': () => t('editor.phrase.signatureFailed'),
  'Find definition failed': () => t('editor.phrase.definitionFailed'),
  'Finding references failed': () => t('editor.phrase.referencesFailed'),
}

/**
 * The texts that CodeMirror itself shows or reads out. Each one is read when the object is
 * spread or indexed, that is when an editor state is made, so it follows the active language.
 */
export const germanPhrases: Record<string, string> = Object.defineProperties(
  {},
  Object.fromEntries(
    Object.entries(phrases).map(([phrase, text]) => [phrase, { get: text, enumerable: true }]),
  ),
)
