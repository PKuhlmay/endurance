import { dialog, type BrowserWindow } from 'electron'
import { t } from '../i18n'

/*
 * The native dialogs of the start screen. What the user confirms here decides where something
 * is created that the UI then gets access to, so the UI has no say in them.
 */

export async function chooseCloneParent(window: BrowserWindow | null): Promise<string | null> {
  if (window === null) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    // `message` is shown on a Mac only; the others show the title.
    title: t('start.main.dialog.cloneMessage'),
    message: t('start.main.dialog.cloneMessage'),
    buttonLabel: t('start.main.dialog.cloneButton'),
    properties: ['openDirectory', 'createDirectory'],
  })
  return canceled ? null : (filePaths[0] ?? null)
}

/** The save dialog asks for name and place at once; the folder itself is not made by it. */
export async function chooseNewProjectFolder(window: BrowserWindow | null): Promise<string | null> {
  if (window === null) return null
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: t('start.main.dialog.newTitle'),
    message: t('start.main.dialog.newMessage'),
    nameFieldLabel: t('start.main.dialog.newNameLabel'),
    buttonLabel: t('start.main.dialog.newButton'),
    properties: ['createDirectory'],
    showsTagField: false,
  })
  return canceled || !filePath ? null : filePath
}
