import { isHtmlPath, type PathKind } from '../../../../shared/files'
import { t } from '../../i18n'
import { mainKey, otherKey, shortcutLabel } from '../../platform'

/** What the context menus of the file tree and of the editor tabs offer for a path. */
export type PathMenuAction = 'copy-path' | 'copy-absolute-path' | 'open-in-browser'

export interface PathMenuItem {
  action: PathMenuAction
  label: string
  key?: string
}

/** Which spelling of the path a copy action puts on the clipboard. */
export const pathKinds: Record<'copy-path' | 'copy-absolute-path', PathKind> = {
  'copy-path': 'relative',
  'copy-absolute-path': 'absolute',
}

/** What a menu is for: the project folder, a file or folder, or a file that a browser shows. */
export type PathTarget = 'project' | 'entry' | 'html-file'

/** The target for a row or tab: `isFile` is false for a folder and for a comparison. */
export const pathTargetOf = (isFile: boolean, name: string): PathTarget =>
  isFile && isHtmlPath(name) ? 'html-file' : 'entry'

/**
 * Whether the header of the editor offers "Im Browser öffnen" (IDE-96) for the file in front:
 * a `.html` or `.htm` file. While a comparison is in front, no file is (`path` is null).
 */
export const canOpenInBrowser = (path: string | null): boolean => path !== null && pathTargetOf(true, path) === 'html-file'

/** The entries for a path; the project folder itself has no relative path. */
export const pathMenuItems = (target: PathTarget): PathMenuItem[] => [
  ...(target === 'project'
    ? []
    : [
        {
          action: 'copy-path' as const,
          label: t('files.pathMenu.copyPath'),
          key: shortcutLabel('⇧⌘C'),
        },
      ]),
  { action: 'copy-absolute-path', label: t('files.pathMenu.copyAbsolutePath') },
  ...(target === 'html-file'
    ? [{ action: 'open-in-browser' as const, label: t('files.pathMenu.openInBrowser') }]
    : []),
]

/**
 * Where ⇧⌘C is not ours: in the terminals (xterm) and in what takes typed text. A check box or a
 * button is not one of those (IDE-153): the key works in the list of changes.
 */
export const typingTargets =
  '.xterm, textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="range"], [type="color"], [type="file"], [type="image"])'

/** ⇧⌘C, and nothing else. */
export const isCopyPathShortcut = (
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'shiftKey' | 'ctrlKey' | 'altKey'>,
): boolean =>
  mainKey(event) && event.shiftKey && !otherKey(event) && !event.altKey && event.key.toLowerCase() === 'c'
