import { cssLanguage } from '@codemirror/lang-css'
import { jsonLanguage } from '@codemirror/lang-json'
import { sassLanguage } from '@codemirror/lang-sass'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

/** The look of the editor in the "Werkbank" design. The values are in styles/tokens.css. */

const keyword = 'var(--color-syntax-keyword)'
const string = 'var(--color-syntax-string)'
const comment = 'var(--color-syntax-comment)'
const callable = 'var(--color-syntax-function)'
const type = 'var(--color-syntax-type)'
const muted = 'var(--color-text-muted)'

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.bool, tags.null, tags.self, tags.atom], color: keyword },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], color: string },
  { tag: tags.attributeValue, color: string },
  { tag: tags.comment, color: comment, fontStyle: 'italic' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.tagName],
    color: callable,
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.number, tags.attributeName],
    color: type,
  },
  { tag: [tags.special(tags.variableName), tags.unit, tags.escape, tags.color], color: type },
  { tag: tags.meta, color: muted },
  // Markdown
  { tag: tags.heading, color: callable, fontWeight: '500' },
  { tag: tags.strong, fontWeight: '500' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--color-accent)', textDecoration: 'underline' },
  { tag: tags.monospace, color: string },
  { tag: tags.quote, color: comment },
])

// Property names are colored where they are the vocabulary of the file, not in program code.
const propertyNames = [jsonLanguage, cssLanguage, sassLanguage].map((scope) =>
  HighlightStyle.define([{ tag: tags.propertyName, color: callable }], { scope }),
)

const frame = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-text)',
    fontSize: 'var(--font-size-editor)',
  },
  '&.cm-focused': { outline: 'none' },
  // A frame on top of the content says which area has the keys (IDE-174).
  '&.cm-focused::after': {
    content: '""',
    position: 'absolute',
    inset: '0',
    border: '2px solid var(--color-accent)',
    pointerEvents: 'none',
    zIndex: 'var(--z-raised)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-code)',
    lineHeight: 'var(--code-line-height)',
  },
  '.cm-content': { padding: 'var(--space-1) 0', caretColor: 'var(--color-text)' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-line-number)',
    border: 'none',
  },
  // With the padding of the lines, the text starts 56 px from the left, as in the design.
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '50px', padding: '0 14px 0 0' },
  '.cm-activeLine': { backgroundColor: 'var(--color-active-line)' },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--color-active-line)',
    color: 'var(--color-text)',
  },
  // Selection under the text: the active line must not cover it.
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { backgroundColor: 'var(--color-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--color-selection-match)' },
  '.cm-searchMatch': { backgroundColor: 'var(--color-waiting-surface)' },
  '.cm-searchMatch-selected': { outline: '1px solid var(--color-waiting)' },
  // A frame as well as the fill: a bracket and a selection must not look the same.
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--color-selection)',
    outline: '1px solid var(--color-line-strong)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--color-ground)',
    color: 'var(--color-text)',
    fontFamily: 'var(--font-ui)',
  },
  '.cm-panels-top': { borderBottom: '1px solid var(--color-line)' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': {
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--font-size-small)',
  },
})

export const werkbankTheme: Extension = [
  frame,
  syntaxHighlighting(colors),
  ...propertyNames.map((style) => syntaxHighlighting(style)),
]
