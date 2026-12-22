/**
 * The changed files of a project as a tree of folders (IDE-74). Pure: the list component draws
 * what `visibleRows` returns, and the stores say which folders are open and which files are
 * checked.
 */
import { isCheckable, isDiscardable, type GitChange } from '../../../shared/git'
import { breadcrumbs } from '../../../shared/paths'

export interface FileNode {
  kind: 'file'
  name: string
  change: GitChange
}

export interface FolderNode {
  kind: 'folder'
  /** The path below the project's folder of the last folder of the row: of a chain, the innermost. */
  key: string
  /**
   * The path of the first folder of the row. The open state hangs on this one: a chain that
   * splits below it, or grows, keeps the row's state, which its `key` would not.
   */
  top: string
  /** What the row says: one part, or several joined with "/" for a chain of folders. */
  name: string
  children: TreeNode[]
  /** Every change below the folder, in the order of the tree. */
  changes: GitChange[]
}

export type TreeNode = FileNode | FolderNode

interface Directory {
  name: string
  directories: Map<string, Directory>
  files: FileNode[]
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const byName = (a: { name: string }, b: { name: string }): number =>
  collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

function collect(root: string, changes: GitChange[]): Directory {
  const top: Directory = { name: '', directories: new Map(), files: [] }
  for (const change of changes) {
    const parts = breadcrumbs(root, change.path)
    const name = parts.pop() ?? ''
    let directory = top
    for (const part of parts) {
      let next = directory.directories.get(part)
      if (!next) {
        next = { name: part, directories: new Map(), files: [] }
        directory.directories.set(part, next)
      }
      directory = next
    }
    directory.files.push({ kind: 'file', name, change })
  }
  return top
}

function folderNodes(directory: Directory, parentKey: string): FolderNode[] {
  return [...directory.directories.values()].sort(byName).map((first) => {
    // A chain of folders that each hold only one folder is one row.
    let last = first
    let name = first.name
    let key = parentKey === '' ? first.name : `${parentKey}/${first.name}`
    const top = key
    while (last.files.length === 0 && last.directories.size === 1) {
      const [only] = last.directories.values() as IterableIterator<Directory>
      if (!only) break
      last = only
      name = `${name}/${only.name}`
      key = `${key}/${only.name}`
    }
    const children: TreeNode[] = [...folderNodes(last, key), ...last.files.sort(byName)]
    return {
      kind: 'folder',
      key,
      top,
      name,
      children,
      changes: children.flatMap((child) => (child.kind === 'file' ? [child.change] : child.changes)),
    }
  })
}

/**
 * Folders first, then files, each by name; only in the project's own folder the files come
 * first, so that they stay in sight above the folders. A file sits under the folder of its
 * (new) path, so a rename is where the file is now.
 */
export function buildChangeTree(root: string, changes: GitChange[]): TreeNode[] {
  const top = collect(root, changes)
  return [...top.files.sort(byName), ...folderNodes(top, '')]
}

const built = new WeakMap<GitChange[], { root: string; tree: TreeNode[] }>()

/**
 * `buildChangeTree`, once per list: the list and the header above it (IDE-87) ask for the same
 * tree. The list is replaced as a whole when git reports something new.
 */
export function changeTreeOf(root: string, changes: GitChange[]): TreeNode[] {
  const known = built.get(changes)
  if (known?.root === root) return known.tree
  const tree = buildChangeTree(root, changes)
  built.set(changes, { root, tree })
  return tree
}

/** The `top` of every folder row of the tree, open or not: what the open state hangs on. */
export function folderKeys(tree: TreeNode[]): string[] {
  return tree.flatMap((node) => (node.kind === 'folder' ? [node.top, ...folderKeys(node.children)] : []))
}

interface RowBase {
  /** A file by its path, a folder as `folder:` and its key. Unique in the list. */
  id: string
  /** From 1, for `aria-level` and the indent. */
  level: number
  /** Among the rows with the same parent, from 1: `aria-posinset` and `aria-setsize`. */
  position: number
  setSize: number
  /** The `id` of the folder row above, or null in the project's own folder. */
  parent: string | null
}

export interface FileRow extends RowBase {
  kind: 'file'
  change: GitChange
}

export interface FolderRow extends RowBase {
  kind: 'folder'
  key: string
  /** See `FolderNode.top`: what `expanded` and the buttons of the row hang on. */
  top: string
  name: string
  expanded: boolean
  changes: GitChange[]
}

export type ChangeRow = FileRow | FolderRow

export const folderId = (key: string): string => `folder:${key}`

/** The rows that are in sight: what lies below a closed folder is left out. */
export function visibleRows(
  tree: TreeNode[],
  isExpanded: (key: string) => boolean,
): ChangeRow[] {
  const rows: ChangeRow[] = []
  const add = (nodes: TreeNode[], level: number, parent: string | null): void => {
    nodes.forEach((node, index) => {
      const base = { level, position: index + 1, setSize: nodes.length, parent }
      if (node.kind === 'file') {
        rows.push({ ...base, kind: 'file', id: node.change.path, change: node.change })
        return
      }
      const expanded = isExpanded(node.top)
      const id = folderId(node.key)
      rows.push({
        ...base,
        kind: 'folder',
        id,
        key: node.key,
        top: node.top,
        name: node.name,
        expanded,
        changes: node.changes,
      })
      if (expanded) add(node.children, level + 1, id)
    })
  }
  add(tree, 1, null)
  return rows
}

export interface CheckState {
  checked: boolean
  /** Some of the files below are checked, not all. */
  indeterminate: boolean
  /** There is nothing below that can be checked. */
  disabled: boolean
}

/**
 * The checkbox of each folder among `rows`, by row id, worked out once for each. A row reads
 * three values of it, and each is a walk over every change below the folder (IDE-187).
 */
export function folderCheckStates(
  rows: readonly ChangeRow[],
  isChecked: (change: GitChange) => boolean,
): Map<string, CheckState> {
  const states = new Map<string, CheckState>()
  for (const row of rows) {
    if (row.kind === 'folder') states.set(row.id, folderCheckState(row.changes, isChecked))
  }
  return states
}

/** The checkbox of a folder. Changes that cannot be checked are left out, as in "select all". */
export function folderCheckState(
  changes: GitChange[],
  isChecked: (change: GitChange) => boolean,
): CheckState {
  const checkable = changes.filter(isCheckable)
  if (checkable.length === 0) return { checked: false, indeterminate: false, disabled: true }
  const count = checkable.filter(isChecked).length
  return {
    checked: count === checkable.length,
    indeterminate: count > 0 && count < checkable.length,
    disabled: false,
  }
}

/**
 * What "Ausgewählte verwerfen" discards when the menu is open on `change` (IDE-193): the checked
 * changes that can be discarded, when there are several and `change` is one of them; else none.
 */
export function selectionToDiscard(checked: readonly GitChange[], change: GitChange): GitChange[] {
  const selected = checked.filter(isDiscardable)
  return selected.length > 1 && selected.some((each) => each.path === change.path) ? selected : []
}
