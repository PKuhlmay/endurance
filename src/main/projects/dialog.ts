import { dialog, type BrowserWindow } from 'electron'

/**
 * The native folder dialog. What the user picks here gets access, so the UI has no say in it:
 * no start folder and no other options.
 */
export async function chooseProjectFolders(window: BrowserWindow | null): Promise<string[]> {
  if (window === null) return []
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    message: 'Ordner als Projekt öffnen',
    buttonLabel: 'Öffnen',
    properties: ['openDirectory', 'multiSelections', 'createDirectory'],
  })
  return canceled ? [] : filePaths
}
