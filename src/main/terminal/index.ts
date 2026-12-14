/** The terminals: programs in pseudo-terminals of the main process. */
import { app, dialog, shell, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { spawn } from 'node-pty'
import type { MainContext } from '../domain'
import { getUserEnvironment } from '../environment'
import { externalOpener } from '../files/system'
import { currentPlatform } from '../platform'
import { isHiddenTestRun } from '../window/test-run'
import { registerTerminalHandlers, type TerminalHost } from './host'
import { registerHtmlLinkIpc } from './html-link'
import { endTerminalsBeforeQuit, guardWindow, mayReload, type ConfirmNow } from './lifecycle'
import { systemProcesses } from './processes'
import { createPtyService } from './pty-service'
import { proceedResponse } from './questions'
import { windowsProcesses } from './windows-processes'

export type { TerminalHost } from './host'
export type { Program } from './programs'
export type { PtySession } from './pty-service'

async function confirm(window: BrowserWindow | null, question: MessageBoxOptions): Promise<boolean> {
  if (!window) return false
  const { response } = await dialog.showMessageBox(window, question)
  return response === proceedResponse
}

const confirmNow =
  (window: BrowserWindow): ConfirmNow =>
  (question) => {
    // The question hangs on the window; in a minimized one it would not be seen.
    if (window.isMinimized()) window.restore()
    return dialog.showMessageBoxSync(window, question) === proceedResponse
  }

/**
 * Returns the terminals of the UI. A domain that runs another program in a terminal starts it
 * with `start`, from main-process code only.
 */
export function registerTerminalIpc(context: MainContext): TerminalHost {
  const host = registerTerminalHandlers(context, {
    pty: createPtyService({
      spawn,
      processes: currentPlatform() === 'win32' ? windowsProcesses : systemProcesses,
      platform: currentPlatform(),
    }),
    environment: getUserEnvironment,
    appVersion: app.getVersion(),
    confirm: (question) => confirm(context.window(), question),
  })
  registerHtmlLinkIpc(
    context.ipc,
    externalOpener(isHiddenTestRun(app, process.env), (url) => shell.openExternal(url)),
  )
  app.on('browser-window-created', (_event, window) => guardWindow(window, host, confirmNow(window)))
  endTerminalsBeforeQuit(app, host)
  return host
}

/**
 * "Neu laden" in the menu. It ends the terminals, so it asks first while jobs or Claude
 * sessions run.
 */
export function reloadWindow(window: BrowserWindow, host: TerminalHost, ignoreCache: boolean): void {
  if (!mayReload(host, confirmNow(window))) return
  if (ignoreCache) window.webContents.reloadIgnoringCache()
  else window.webContents.reload()
}
