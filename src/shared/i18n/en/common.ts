import type { Translated } from '../translation'
import type { common as german } from '../de/common'

/** English texts of the area "common". The same keys as the German file. */
export const common: Translated<typeof german> = {
  'common.close': 'Close',
  'common.copy': 'Copy',
  'common.details': 'Details',
  'common.loading': 'Loading …',
  // The shared notice (IDE-195): the name of its kind, for a screen reader; the ×; the status bar's variant
  'common.notice.information': 'Note',
  'common.notice.warning': 'Warning',
  'common.notice.error': 'Error',
  'common.notice.dismiss': 'Dismiss',
  'common.notice.showAll': 'Show the whole text',
  'common.notice.copied': 'Copied',
  'common.hits': { one: '{count} result', other: '{count} results' },
  'common.noHits': 'No results',
  'common.cancel': 'Cancel',
  'common.folderDialogFailed': 'The folder dialog could not be opened.',
  // The names of modifier keys on a keyboard that has no ⌘, see `shortcutLabel`.
  'common.key.ctrl': 'Ctrl',
  'common.key.alt': 'Alt',
  'common.key.shift': 'Shift',
  'common.key.backspace': 'Backspace',
  'common.key.delete': 'Delete',
  // What the system calls things, see platform.ts.
  'common.fileManager.other': 'file manager',
  'common.secretStore.darwin': 'Keychain',
  'common.secretStore.win32': 'Credential Manager',
  'common.secretStore.other': 'key store',
  'common.secretStore.ownerDarwin': 'this Mac’s',
  'common.secretStore.ownerWin32': 'Windows',
  'common.secretStore.ownerOther': 'this system’s',
  'common.secretStore.named': '{owner} {store}',
}
