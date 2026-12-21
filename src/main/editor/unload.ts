import type { BrowserWindow, WebContents } from 'electron'
import { t } from '../i18n'
import { showQuestionSync } from '../native-dialog'

/** How long an answer of "without saving" holds: the window closes at once after it. */
const approvalMs = 5000

/** The pages whose user has chosen to go on without saving, until the time in it. */
const approved = new WeakMap<WebContents, number>()

/**
 * The user has answered the question before closing with "without saving": the page's own
 * objection to being unloaded must not ask the same thing a second time (IDE-192).
 */
export function approveDiscarding(contents: WebContents): void {
  approved.set(contents, Date.now() + approvalMs)
}

const isApproved = (contents: WebContents): boolean => (approved.get(contents) ?? 0) > Date.now()

/**
 * Closing the window, quitting and reloading all unload the page. While it holds unsaved text,
 * the page objects (`beforeunload`), and Electron then silently does nothing. This asks the
 * user instead. Without the answer "Verwerfen", the page stays, and `onKept` is called.
 *
 * Closing the window and quitting ask earlier, with the processes in the same question
 * (main/terminal/lifecycle.ts); what the user said there is not asked again. This stays for
 * the reload and for text that the page had not reported yet.
 */
export function askBeforeDiscarding(window: BrowserWindow, onKept: () => void = () => {}): void {
  window.webContents.on('will-prevent-unload', (event) => {
    // Preventing this event lets the page unload after all.
    if (isApproved(window.webContents)) {
      event.preventDefault()
      return
    }
    // The question hangs on the window. In a minimized one, quitting would seem to do nothing.
    if (window.isMinimized()) window.restore()
    const choice = showQuestionSync(window, {
      type: 'warning',
      message: t('editor.main.discardMessage'),
      detail: t('editor.main.discardDetail'),
      buttons: [t('editor.unsaved.cancel'), t('editor.unsaved.discard')],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice === 1) event.preventDefault()
    else onKept()
  })
}
