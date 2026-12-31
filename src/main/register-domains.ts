import { app } from 'electron'
import { registerAppIpc } from './app'
import { registerClaudeIpc } from './claude'
import type { MainContext } from './domain'
import { registerEditorIpc } from './editor'
import { registerFilesIpc } from './files'
import { registerGitIpc } from './git'
import { registerJiraIpc } from './jira'
import { registerLanguageIpc } from './language'
import { registerProcessesIpc } from './processes'
import { registerProjectsIpc } from './projects'
import { askToTrust, chooseProjectFolders } from './projects/dialog'
import { registerSearchIpc } from './search'
import { registerStartIpc } from './start'
import { registerStateIpc } from './state'
import type { SessionStore } from './state/session'
import { registerTerminalIpc, type TerminalHost } from './terminal'
import type { Updater } from './update/controller'
import { registerUpdateIpc } from './update'
import { registerUsageIpc } from './usage'

/** One line per domain. Returns what other parts of the main process need. */
export function registerDomains(
  context: MainContext,
  session: SessionStore,
): { terminals: TerminalHost; updates: Updater } {
  registerAppIpc(context.ipc, app)
  registerProjectsIpc(
    context.ipc,
    context.projects,
    () => chooseProjectFolders(context.window()),
    (root) => askToTrust(context.window(), root),
    context.send,
  )
  const unsaved = registerEditorIpc(context)
  registerFilesIpc(context)
  const gitRunning = registerGitIpc(context)
  registerJiraIpc(context)
  registerLanguageIpc(context)
  registerSearchIpc(context)
  registerStartIpc(context)
  registerStateIpc(context, session)
  // The questions before quitting say whether the sessions come back at the next start (IDE-194).
  const restoresOnStart = (): boolean => session.restoresOnStart()
  const terminals = registerTerminalIpc(context, restoresOnStart, { gitRunning, unsaved })
  registerClaudeIpc(context, terminals, session)
  registerProcessesIpc(context, terminals)
  // After the terminals: the restart asks about what runs in them.
  const updates = registerUpdateIpc(context, terminals, restoresOnStart)
  registerUsageIpc(context)
  return { terminals, updates }
}
