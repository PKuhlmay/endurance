/**
 * The height of the rows of lists, in px. A list that is drawn by index (file tree, changes, Git
 * history) places each row by `index * height`, so the script needs the number as well as the
 * style sheet. This is the one place: `applyRowHeights` sets the custom properties that the
 * styles read (`--row-height` and the others below), and the components import the same constants.
 */
export const rowHeights = {
  /** Rows of the changes and of the Git history. */
  list: 24,
  /** Rows of the file tree. */
  tree: 26,
  /** Rows of pickers and of the Jira and worktree lists, which have more room. */
  roomy: 28,
} as const

export function applyRowHeights(root: HTMLElement): void {
  root.style.setProperty('--row-height', `${rowHeights.list}px`)
  root.style.setProperty('--row-height-tree', `${rowHeights.tree}px`)
  root.style.setProperty('--row-height-roomy', `${rowHeights.roomy}px`)
}
