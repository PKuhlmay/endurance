import type { EntryKind } from '../../../../shared/files'
import { t } from '../../i18n'
import { mainKey, shortcutKeys } from '../../platform'
import { pathMenuItems, pathTargetOf, type PathMenuAction } from './path-menu'

/** What the context menu of the file tree offers (IDE-176, IDE-198). */
export type TreeMenuAction =
  | 'open'
  | 'toggle'
  | 'new-file'
  | 'new-folder'
  | 'rename'
  | 'trash'
  | 'reveal'
  | 'ignore'
  | PathMenuAction

export interface TreeMenuItem {
  action: TreeMenuAction
  label: string
  key?: string
  disabled?: boolean
  /** A line above the item: the groups of the menu are told apart by it. */
  separatorBefore?: boolean
}

/** The row that the menu was opened on; `null` for the project folder itself. */
export interface TreeMenuRow {
  kind: EntryKind
  name: string
  expanded: boolean
}

/**
 * Open (or open up) first, then what is new, then where the entry is, then what changes it,
 * and the Trash last, apart from the rest, as the one thing that takes something away. The
 * project folder itself has no row: it cannot be opened, renamed or deleted.
 */
export function treeMenuItems(
  row: TreeMenuRow | null,
  { manager, canIgnore }: { manager: string; canIgnore: boolean },
): TreeMenuItem[] {
  const where = pathMenuItems(row ? pathTargetOf(row.kind === 'file', row.name) : 'project')
  const items: TreeMenuItem[] = []
  if (row?.kind === 'file') items.push({ action: 'open', label: t('files.tree.menu.open') })
  else if (row?.kind === 'folder') {
    items.push({
      action: 'toggle',
      label: t(row.expanded ? 'files.tree.menu.collapse' : 'files.tree.menu.expand'),
    })
  }
  items.push(
    { action: 'new-file', label: t('files.tree.menu.newFile'), separatorBefore: items.length > 0 },
    { action: 'new-folder', label: t('files.tree.menu.newFolder') },
    { action: 'reveal', label: t('files.tree.menu.reveal', { manager }), separatorBefore: true },
    ...where,
  )
  if (row) {
    items.push(
      { action: 'rename', label: t('files.tree.menu.rename'), key: 'F2', separatorBefore: true },
      // For what git neither tracks nor ignores; greyed out for the rest (IDE-85).
      { action: 'ignore', label: t('files.tree.menu.ignore'), disabled: !canIgnore },
      {
        action: 'trash',
        label: t('files.tree.menu.trash'),
        key: shortcutKeys('trashFile'),
        separatorBefore: true,
      },
    )
  }
  return items
}

/**
 * Delete moves to the Trash, and so does ⌘⌫, as in the Finder. The bare Backspace does not: it
 * is where a hand goes to take back a letter, and the tree has no text to take it from.
 */
export function isTrashKey(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>,
  platform?: string,
): boolean {
  return event.key === 'Delete' || (event.key === 'Backspace' && mainKey(event, platform))
}
