import type { ShortcutId } from '../../../../shared/shortcuts'
import { t } from '../../i18n'
import { shortcutKeys, type Platform } from '../../platform'

/** The functions that an empty editor names: the ways to get a file into it (IDE-196). */
export const emptyEditorShortcuts: readonly ShortcutId[] = ['quickOpen', 'search', 'nextArea']

export interface EmptyEditorKey {
  id: ShortcutId
  label: string
  keys: string
}

/** The text and the keys come from the list of shortcuts, so a changed key changes here, too. */
export function emptyEditorKeys(platform?: Platform): EmptyEditorKey[] {
  return emptyEditorShortcuts.map((id) => ({
    id,
    label: t(`keyboard.shortcut.${id}`),
    keys: shortcutKeys(id, platform),
  }))
}
