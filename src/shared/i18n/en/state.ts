import type { Translated } from '../translation'
import type { state as german } from '../de/state'

/** English texts of the area "state". The same keys as the German file. */
export const state: Translated<typeof german> = {
  'state.error.load': 'The state from last time could not be loaded.',
  'state.error.projects':
    'The open projects could not be loaded. The saved session stays as it was; this session is not saved.',
  'state.error.apply':
    'The state from last time could not be applied. The saved session stays as it was; this session is not saved.',
  'state.error.setting': 'The setting could not be saved.',
  'state.notice.dismiss': 'Dismiss notice',

  // --- Notices of the main process about the file of the saved state -------------------------
  'state.main.unreadable.copy': 'The saved state was unreadable. A copy is at {copy}',
  'state.main.unreadable.noCopy':
    'The saved state was unreadable. A copy could not be made. To keep the file, nothing will be saved: {file}',
  'state.main.newer.copy':
    'The saved state comes from a newer version of Endurance and was not loaded. A copy is at {copy}',
  'state.main.newer.noCopy':
    'The saved state comes from a newer version of Endurance and was not loaded. A copy could not be made. To keep the file, nothing will be saved: {file}',
  'state.main.partlyInvalid.copy':
    'Part of the saved state was unusable. A copy is at {copy}',
  'state.main.partlyInvalid.noCopy':
    'Part of the saved state was unusable. A copy could not be made. To keep the file, nothing will be saved: {file}',
  'state.main.notRestored': 'Not restored: {folders}',
}
