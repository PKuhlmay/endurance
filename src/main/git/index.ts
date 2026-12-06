/** Git: the status of the open projects, and what changes their repositories. */
import { app, shell } from 'electron'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { finderShower } from '../files/system'
import { isHiddenTestRun } from '../window/test-run'
import { confirmDiscard } from './dialog'
import { registerGitHandlers } from './service'

export const registerGitIpc: RegisterDomain = (context) => {
  const { dispose } = registerGitHandlers(context, {
    environment: async () => (await getUserEnvironment()).env,
    confirm: (question) => confirmDiscard(context.window(), question),
    trashItem: (path) => shell.trashItem(path),
    showInFinder: finderShower(isHiddenTestRun(app, process.env), (path) =>
      shell.showItemInFolder(path),
    ),
  })
  // Closing a project ends what runs for it; quitting does not close projects.
  app.on('will-quit', dispose)
}
