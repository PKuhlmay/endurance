/** What happens to the terminals, Claude sessions among them, when window or app go away. */
import type { App, BrowserWindow, MessageBoxOptions } from 'electron'
import type { TerminalHost } from './host'
import { closeQuestion, hasOpenWork } from './questions'

/*
 * The three questions below are answered in the same turn: Electron wants `preventDefault` of
 * the window's `close` at once, and the callers of the other two take a boolean. So they read the
 * processes with `openWorkNow`; everything else that asks (`close`, `confirmCloseProject`) waits
 * for `openWork` instead of blocking (IDE-179).
 */

/** Asks the user without giving control back. True means: go ahead. */
export type ConfirmNow = (question: MessageBoxOptions) => boolean

/** Whether the page may be reloaded, which ends all terminals. */
export function mayReload(
  host: Pick<TerminalHost, 'openWorkNow'>,
  confirm: ConfirmNow,
): boolean {
  const work = host.openWorkNow()
  return !hasOpenWork(work) || confirm(closeQuestion({ what: 'reload' }, work))
}

/**
 * Whether the app may restart to install an update (IDE-188): it ends all terminals.
 * `restoresOnStart` says whether the next start reopens the projects, and with them the Claude
 * sessions (IDE-194); it is read when the question is asked.
 */
export function mayRestartForUpdate(
  host: Pick<TerminalHost, 'openWorkNow'>,
  confirm: ConfirmNow,
  restoresOnStart: () => boolean,
): boolean {
  const work = host.openWorkNow()
  return (
    !hasOpenWork(work) ||
    confirm(closeQuestion({ what: 'update', restoresOnStart: restoresOnStart() }, work))
  )
}

/**
 * Closing the window quits the app and ends the terminals, so it asks first while jobs or
 * Claude sessions run, unless the app quits to install an update (`restarting`): the question
 * for that came before. `restoresOnStart` is as for `mayRestartForUpdate`.
 * A page that has been loaded anew cannot reach the terminals of the old one: they end.
 */
export function guardWindow(
  window: Pick<BrowserWindow, 'on' | 'webContents'>,
  host: Pick<TerminalHost, 'openWorkNow' | 'closeAll'>,
  confirm: ConfirmNow,
  restoresOnStart: () => boolean,
  restarting: () => boolean = () => false,
): void {
  // Before the page is asked whether it may go. Nothing ends here, so it can still say no.
  window.on('close', (event) => {
    if (restarting()) return
    const work = host.openWorkNow()
    const question = closeQuestion({ what: 'quit', restoresOnStart: restoresOnStart() }, work)
    if (hasOpenWork(work) && !confirm(question)) event.preventDefault()
  })
  const pageGone = (): void => void host.closeAll()
  window.webContents.on('did-navigate', pageGone)
  window.webContents.on('render-process-gone', pageGone)
}

/** Holds the app back until the processes of all terminals have ended. */
export function endTerminalsBeforeQuit(
  app: Pick<App, 'on' | 'quit'>,
  host: Pick<TerminalHost, 'isBusy' | 'shutDown'>,
): void {
  let finished = false
  app.on('will-quit', (event) => {
    if (finished || !host.isBusy()) return
    event.preventDefault()
    void host
      .shutDown()
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        finished = true
        app.quit()
      })
  })
}
