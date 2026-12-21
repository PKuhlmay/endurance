/** The Claude sessions: the unchanged `claude` program, run in terminals of the app. */
import { app, Notification, shell } from 'electron'
import { join } from 'node:path'
import type { MainContext } from '../domain'
import { showQuestion } from '../native-dialog'
import { currentPlatform, findOnPath } from '../platform'
import type { SessionStore } from '../state/session'
import { getUserEnvironment, refreshUserEnvironment } from '../environment'
import type { TerminalHost } from '../terminal'
import { isHiddenTestRun } from '../window/test-run'
import { notificationFactory, registerSessionNotifications } from './notifications'
import { registerClaudeHandlers } from './service'
import { createHookReceiver } from './status/hook-receiver'
import { createHookService } from './status/hook-service'

export function registerClaudeIpc(
  context: MainContext,
  terminals: TerminalHost,
  session: Pick<SessionStore, 'keepClaudeSessions'>,
): void {
  // Holds the settings and tokens of the running sessions; nothing else belongs into it.
  const folder = join(app.getPath('userData'), 'claude-hooks')
  const hooks = createHookService(folder, createHookReceiver(), async () => {
    const { env } = await getUserEnvironment()
    return findOnPath('curl', env['PATH'], undefined, currentPlatform()) ?? 'curl'
  })
  // After the terminals have ended, which holds `will-quit` back: their SessionEnd hooks run
  // until then.
  app.on('quit', () => hooks.dispose())
  const service = registerClaudeHandlers(context, {
    terminals,
    keep: (source) => session.keepClaudeSessions(source),
    environment: getUserEnvironment,
    refreshEnvironment: refreshUserEnvironment,
    hooks,
    removal: {
      async confirm(question) {
        const window = context.window()
        if (!window) return false
        // The second button is "remove"; the first one, which keeps, is the default.
        return (await showQuestion(window, question)).response === 1
      },
      trash: (path) => shell.trashItem(path),
    },
  })
  const notifications = registerSessionNotifications(context, {
    status: service.status,
    titleOf: service.titleOf,
    create: notificationFactory(
      isHiddenTestRun(app, process.env),
      (content) => new Notification(content),
    ),
    activateApp: () => app.focus({ steal: true }),
  })
  // None stays behind in the Notification Center: after the quit, a click would lead nowhere.
  app.on('will-quit', () => notifications.dispose())
  // The terminal domain ends the programs of a page that is gone; a new one resumes them.
  app.on('browser-window-created', (_event, window) => {
    const pageGone = (): void => service.pageGone()
    window.webContents.on('did-navigate', pageGone)
    window.webContents.on('render-process-gone', pageGone)
  })
}
