/** German texts of the area "state". Keys start with "state.". */
export const state = {
  'state.error.load': 'Der Zustand vom letzten Mal konnte nicht geladen werden.',
  'state.error.projects':
    'Die offenen Projekte konnten nicht geladen werden. Die gespeicherte Sitzung bleibt, wie sie war; diese Sitzung wird nicht gespeichert.',
  'state.error.apply':
    'Der Zustand vom letzten Mal konnte nicht angewendet werden. Die gespeicherte Sitzung bleibt, wie sie war; diese Sitzung wird nicht gespeichert.',
  'state.error.setting': 'Die Einstellung konnte nicht gespeichert werden.',
  'state.notice.dismiss': 'Hinweis schließen',

  // --- Notices of the main process about the file of the saved state -------------------------
  'state.main.unreadable.copy':
    'Der gespeicherte Zustand war nicht lesbar. Eine Kopie liegt unter {copy}',
  'state.main.unreadable.noCopy':
    'Der gespeicherte Zustand war nicht lesbar. Eine Kopie ließ sich nicht anlegen. Damit die Datei erhalten bleibt, wird nichts gespeichert: {file}',
  'state.main.newer.copy':
    'Der gespeicherte Zustand stammt von einer neueren Version von Endurance und wurde nicht übernommen. Eine Kopie liegt unter {copy}',
  'state.main.newer.noCopy':
    'Der gespeicherte Zustand stammt von einer neueren Version von Endurance und wurde nicht übernommen. Eine Kopie ließ sich nicht anlegen. Damit die Datei erhalten bleibt, wird nichts gespeichert: {file}',
  'state.main.partlyInvalid.copy':
    'Ein Teil des gespeicherten Zustands war unbrauchbar. Eine Kopie liegt unter {copy}',
  'state.main.partlyInvalid.noCopy':
    'Ein Teil des gespeicherten Zustands war unbrauchbar. Eine Kopie ließ sich nicht anlegen. Damit die Datei erhalten bleibt, wird nichts gespeichert: {file}',
  'state.main.notRestored': 'Nicht wiederhergestellt: {folders}',
} as const
