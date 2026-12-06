import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron'
import type { DiscardQuestion } from './discard'

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

const lost = 'Das lässt sich nicht rückgängig machen.'

function wording({ kind, path, originalPath }: DiscardQuestion): [string, string] {
  const name = nameOf(path)
  switch (kind) {
    case 'restore':
      return [
        `Änderungen an „${name}“ verwerfen?`,
        `${path}\n\nDie Datei wird auf den Stand des letzten Commits zurückgesetzt, auch was schon vorgemerkt ist. ${lost}`,
      ]
    case 'undelete':
      return [
        `Löschen von „${name}“ verwerfen?`,
        `${path}\n\nDie Datei wird aus dem letzten Commit wiederhergestellt. Vorgemerkte Änderungen an ihr gehen verloren.`,
      ]
    case 'replace':
      return [
        `Änderungen an „${name}“ verwerfen?`,
        `${path}\n\nDie Datei, die jetzt dort liegt, kommt in den Papierkorb. Dann wird der Stand des letzten Commits wiederhergestellt.`,
      ]
    case 'trash':
      return [
        `Neue Datei „${name}“ verwerfen?`,
        `${path}\n\nDie Datei kommt in den Papierkorb und lässt sich von dort zurückholen.`,
      ]
    case 'unstage':
      return [
        `Vormerkung von „${name}“ verwerfen?`,
        `${path}\n\nDie Datei wurde vorgemerkt und danach gelöscht. Der vorgemerkte Inhalt wird verworfen. ${lost}`,
      ]
    case 'rename':
      return [
        `Umbenennung zu „${name}“ verwerfen?`,
        `${originalPath} → ${path}\n\n„${originalPath}“ wird aus dem letzten Commit wiederhergestellt. Was unter dem neuen Namen liegt, kommt mit allen Änderungen in den Papierkorb.`,
      ]
  }
}

/** Cancelling is the default: what is discarded may be gone for good. */
export function discardMessage(question: DiscardQuestion): MessageBoxOptions {
  const [message, detail] = wording(question)
  return {
    type: 'warning',
    message,
    detail,
    buttons: ['Verwerfen', 'Abbrechen'],
    defaultId: 1,
    cancelId: 1,
  }
}

/**
 * The native question before something is discarded. It is asked here and not in the UI, so
 * that no call from the page can discard without the user's answer.
 */
export async function confirmDiscard(
  window: BrowserWindow | null,
  question: DiscardQuestion,
): Promise<boolean> {
  if (window === null) return false
  const { response } = await dialog.showMessageBox(window, discardMessage(question))
  return response === 0
}
