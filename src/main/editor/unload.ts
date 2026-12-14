import { dialog, type BrowserWindow } from 'electron'

/**
 * Closing the window, quitting and reloading all unload the page. While it holds unsaved text,
 * the page objects (`beforeunload`), and Electron then silently does nothing. This asks the
 * user instead. Without the answer "Verwerfen", the page stays, and `onKept` is called.
 */
export function askBeforeDiscarding(window: BrowserWindow, onKept: () => void = () => {}): void {
  window.webContents.on('will-prevent-unload', (event) => {
    // The question hangs on the window. In a minimized one, quitting would seem to do nothing.
    if (window.isMinimized()) window.restore()
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: 'Ungespeicherte Änderungen verwerfen?',
      detail:
        'Mindestens eine Datei ist nicht gespeichert. Beim Schließen, Beenden oder Neuladen ' +
        'geht dieser Text verloren. Zum Speichern „Abbrechen“ wählen.',
      buttons: ['Abbrechen', 'Verwerfen'],
      defaultId: 0,
      cancelId: 0,
    })
    // Preventing this event lets the page unload after all.
    if (choice === 1) event.preventDefault()
    else onKept()
  })
}
