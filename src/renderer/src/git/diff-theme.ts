import { EditorView } from '@codemirror/view'

/**
 * What the comparison adds to the look of the editor: the colors of what differs. Goes before
 * the theme of the editor, so that it wins. The values are in styles/tokens.css.
 */
const side = (name: 'a' | 'b', kind: 'removed' | 'added') => ({
  [`&.cm-merge-${name} .cm-changedLine`]: {
    backgroundColor: `var(--color-diff-${kind}-surface)`,
  },
  [`&.cm-merge-${name} .cm-changedText`]: { background: `var(--color-diff-${kind}-mark)` },
  [`&.cm-merge-${name} .cm-changedLineGutter`]: {
    background: `var(--color-diff-${kind}-gutter)`,
  },
})

export const diffTheme = EditorView.theme({
  ...side('a', 'removed'),
  ...side('b', 'added'),
  // Half the width of the area each: less room for the numbers than in the editor.
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '32px', padding: '0 6px 0 4px' },
  '.cm-content': { outline: 'none' },
  '&.cm-focused .cm-content': { boxShadow: 'inset 0 0 0 1px var(--color-accent)' },
  '.cm-collapsedLines': {
    background: 'var(--color-ground)',
    color: 'var(--color-text-muted)',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--font-size-small)',
  },
})
