import { dialog, type BrowserWindow } from 'electron'
import { t } from '../i18n'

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
      message: t('editor.main.discardMessage'),
      detail: t('editor.main.discardDetail'),
      buttons: [t('editor.unsaved.cancel'), t('editor.unsaved.discard')],
      defaultId: 0,
      cancelId: 0,
    })
    // Preventing this event lets the page unload after all.
    if (choice === 1) event.preventDefault()
    else onKept()
  })
}
