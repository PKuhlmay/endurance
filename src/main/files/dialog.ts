import { dialog, type BrowserWindow } from 'electron'
import type { TrashCandidate } from './operations'

const details: Record<TrashCandidate['kind'], string> = {
  file: 'Die Datei lässt sich aus dem Papierkorb zurückholen.',
  folder: 'Der Ordner wird mit seinem gesamten Inhalt in den Papierkorb gelegt.',
  link: 'Entfernt wird nur die Verknüpfung, nicht ihr Ziel.',
}

/**
 * The native question before something goes to the Trash. It is asked here and not in the UI,
 * so that no call from the page can delete without the user's answer.
 */
export async function confirmTrash(
  window: BrowserWindow | null,
  { name, kind }: TrashCandidate,
): Promise<boolean> {
  if (window === null) return false
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    message: `„${name}“ in den Papierkorb legen?`,
    detail: details[kind],
    buttons: ['In den Papierkorb', 'Abbrechen'],
    defaultId: 0,
    cancelId: 1,
  })
  return response === 0
}
