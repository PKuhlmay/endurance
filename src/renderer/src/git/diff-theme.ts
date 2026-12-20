import { EditorView } from '@codemirror/view'

/**
 * What the comparison adds to the look of the editor: the colors of what differs. Goes before
 * the theme of the editor, so that it wins. The values are in styles/tokens.css.
 */
const side = (name: 'a' | 'b', kind: 'removed' | 'added', sign: '+' | '−') => ({
  [`&.cm-merge-${name} .cm-changedLine`]: {
    backgroundColor: `var(--color-diff-${kind}-surface)`,
  },
  // The colour alone is no more than 1.1 to 2.1 : 1 against the page (IDE-169): the parts that
  // differ are underlined as well, in the strong colour of the strip.
  [`&.cm-merge-${name} .cm-changedText`]: {
    background: `var(--color-diff-${kind}-mark)`,
    textDecoration: 'underline',
    textDecorationColor: `var(--color-diff-${kind}-gutter)`,
    textDecorationThickness: '2px',
    textUnderlineOffset: '2px',
  },
  // A strip with the sign of the change in it: + for what is new, − for what is gone.
  [`&.cm-merge-${name} .cm-changeGutter`]: { width: '1.4em', padding: '0' },
  [`&.cm-merge-${name} .cm-changedLineGutter`]: {
    background: `var(--color-diff-${kind}-surface)`,
    boxShadow: `inset 3px 0 0 var(--color-diff-${kind}-gutter)`,
    color: `var(--color-diff-${kind}-gutter)`,
    fontWeight: '700',
    textAlign: 'center',
  },
  [`&.cm-merge-${name} .cm-changedLineGutter::before`]: { content: `"${sign}"` },
})

export const diffTheme = EditorView.theme({
  ...side('a', 'removed', '−'),
  ...side('b', 'added', '+'),
  // Half the width of the area each: less room for the numbers than in the editor.
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '32px', padding: '0 var(--space-15) 0 var(--space-1)' },
  '.cm-content': { outline: 'none' },
  '&.cm-focused .cm-content': { boxShadow: 'inset 0 0 0 1px var(--color-accent)' },
  '.cm-collapsedLines': {
    background: 'var(--color-ground)',
    color: 'var(--color-text-muted)',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--font-size-small)',
  },
})
