import { dialog, type BrowserWindow } from 'electron'
import { t } from '../i18n'
import { showQuestion } from '../native-dialog'

/**
 * The native folder dialog. What the user picks here gets access, so the UI has no say in it:
 * no start folder and no other options.
 */
export async function chooseProjectFolders(window: BrowserWindow | null): Promise<string[]> {
  if (window === null) return []
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    // `message` is shown on a Mac only; the others show the title.
    title: t('projects.main.chooseFolder.message'),
    message: t('projects.main.chooseFolder.message'),
    buttonLabel: t('projects.main.chooseFolder.button'),
    properties: ['openDirectory', 'multiSelections', 'createDirectory'],
  })
  return canceled ? [] : filePaths
}

/** Asks whether to trust a folder (IDE-130). Resolves to false for "no" and for no window. */
export type AskTrust = (root: string) => Promise<boolean>

/**
 * The native question. Trust is only ever granted here: the UI can make it appear, but the
 * answer never passes through the UI. The default and the escape key mean "no".
 */
export async function askToTrust(window: BrowserWindow | null, root: string): Promise<boolean> {
  if (window === null) return false
  const { response } = await showQuestion(window, {
    type: 'question',
    message: t('projects.main.trust.message'),
    detail: t('projects.main.trust.detail', { folder: root }),
    buttons: [t('projects.main.trust.yes'), t('projects.main.trust.no')],
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}
