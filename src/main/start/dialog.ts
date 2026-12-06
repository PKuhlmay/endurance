import { dialog, type BrowserWindow } from 'electron'

/*
 * The native dialogs of the start screen. What the user confirms here decides where something
 * is created that the UI then gets access to, so the UI has no say in them.
 */

export async function chooseCloneParent(window: BrowserWindow | null): Promise<string | null> {
  if (window === null) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    message: 'Zielordner zum Klonen wählen. Das Projekt wird darin als neuer Ordner angelegt.',
    buttonLabel: 'Auswählen',
    properties: ['openDirectory', 'createDirectory'],
  })
  return canceled ? null : (filePaths[0] ?? null)
}

/** The save dialog asks for name and place at once; the folder itself is not made by it. */
export async function chooseNewProjectFolder(window: BrowserWindow | null): Promise<string | null> {
  if (window === null) return null
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: 'Neues Projekt anlegen',
    message: 'Name und Ort des neuen Projekts wählen',
    nameFieldLabel: 'Projektname:',
    buttonLabel: 'Anlegen',
    properties: ['createDirectory'],
    showsTagField: false,
  })
  return canceled || !filePath ? null : filePath
}
