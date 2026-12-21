import { t } from '../../i18n'
import { pathMenuItems, type PathMenuAction, type PathTarget } from '../files/path-menu'

/** What the context menu of a tab in the editor area offers. */
export type CloseAction = 'close' | 'close-others' | 'close-all'
export type TabMenuAction = CloseAction | 'blame'

export interface TabMenuItem {
  action: TabMenuAction
  label: string
  disabled: boolean
  /** A line above the item. */
  separatorBefore?: boolean
}

/** The entry of a file tab for its blame column (IDE-84): "Blame anzeigen" or "ausblenden". */
export interface BlameItem {
  label: string
  disabled: boolean
}

export interface ClosableTab {
  id: string
  /** Resolves to whether the tab is gone. */
  close(): Promise<boolean>
}

export const tabMenuItems = (tabCount: number, blame: BlameItem | null = null): TabMenuItem[] => [
  { action: 'close', label: t('editor.tabMenu.close'), disabled: false },
  { action: 'close-others', label: t('editor.tabMenu.closeOthers'), disabled: tabCount < 2 },
  { action: 'close-all', label: t('editor.tabMenu.closeAll'), disabled: false },
  ...(blame ? [{ action: 'blame' as const, ...blame, separatorBefore: true }] : []),
]

export interface FileTabMenuItem {
  action: TabMenuAction | PathMenuAction
  label: string
  key?: string
  disabled?: boolean
  separatorBefore?: boolean
}

export const fileTabMenuItems = (
  tabCount: number,
  blame: BlameItem | null,
  target: PathTarget,
): FileTabMenuItem[] => [
  ...tabMenuItems(tabCount, blame),
  ...pathMenuItems(target).map((item, index) => ({ ...item, separatorBefore: index === 0 })),
]

/** The tabs an action closes, in the order of the tab list. */
export function tabsToClose<T extends { id: string }>(
  tabs: readonly T[],
  target: T,
  action: CloseAction,
): T[] {
  if (action === 'close') return [target]
  if (action === 'close-others') return tabs.filter((tab) => tab.id !== target.id)
  return [...tabs]
}

/**
 * Closes the tabs one after the other, so that there is only one question about unsaved text at
 * a time. A tab that stays (the user cancelled) stops the rest: "Abbrechen" ends the series
 * (IDE-192). Several files are asked about once beforehand (`confirmClosing` of the editor).
 */
export async function closeInOrder(tabs: readonly ClosableTab[]): Promise<void> {
  for (const tab of tabs) if (!(await tab.close())) return
}
