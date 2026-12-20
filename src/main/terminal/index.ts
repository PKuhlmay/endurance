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
import {
  endTerminalsBeforeQuit,
  guardWindow,
  mayReload,
  mayRestartForUpdate,
  type ConfirmNow,
} from './lifecycle'
import { systemProcesses } from './processes'
import { createPtyService } from './pty-service'
import { htmlLinkQuestion, proceedResponse } from './questions'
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
export function registerTerminalIpc(
  context: MainContext,
  restoresOnStart: () => boolean,
): TerminalHost {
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
    {
      folders: () => host.folders(),
      ask: (path) => confirm(context.window(), htmlLinkQuestion(path)),
    },
  )
  // Windows reads the processes with PowerShell, which takes a second: the window must not stand
  // still for it, so there the close asks later (IDE-154).
  const later = currentPlatform() === 'win32'
  app.on('browser-window-created', (_event, window) =>
    guardWindow(
      window,
      host,
      confirmNow(window),
      restoresOnStart,
      () => restartingForUpdate,
      later ? (question) => confirm(window, question) : undefined,
    ),
  )
  endTerminalsBeforeQuit(app, host)
  return host
}

/** The app is about to quit and install an update that the user confirmed (IDE-188). */
let restartingForUpdate = false

/**
 * "Installieren und neu starten": asks like quitting does while jobs or Claude sessions run. On
 * "Neu starten" the window no longer asks when it closes; if the restart then does not happen,
 * `cancelRestartForUpdate` takes that back.
 */
export function confirmRestartForUpdate(
  window: BrowserWindow,
  host: TerminalHost,
  restoresOnStart: () => boolean,
): boolean {
  if (!mayRestartForUpdate(host, confirmNow(window), restoresOnStart)) return false
  restartingForUpdate = true
  return true
}

export function cancelRestartForUpdate(): void {
  restartingForUpdate = false
}

/**
 * "Neu laden" in the menu. It ends the terminals, so it asks first while jobs or Claude
 * sessions run.
 */
export function reloadWindow(window: BrowserWindow, host: TerminalHost, ignoreCache: boolean): void {
  void reload(window, host, ignoreCache).catch((error: unknown) => console.error(error))
}

async function reload(window: BrowserWindow, host: TerminalHost, ignoreCache: boolean): Promise<void> {
  // The app goes on while the processes are read and the question is open; a second click on the
  // menu item meanwhile does not ask again.
  if (reloading) return
  reloading = true
  try {
    if (window.isMinimized()) window.restore()
    if (!(await mayReload(host, (question) => confirm(window, question)))) return
    if (window.isDestroyed()) return
    if (ignoreCache) window.webContents.reloadIgnoringCache()
    else window.webContents.reload()
  } finally {
    reloading = false
  }
}

let reloading = false
