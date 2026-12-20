/** Git: the status of the open projects, and what changes their repositories. */
import { app, clipboard, shell } from 'electron'
import { join } from 'node:path'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { finderShower } from '../files/system'
import { rootsOfSavedProjects } from '../projects/trust'
import { isHiddenTestRun } from '../window/test-run'
import { createCommitTemplates } from './commit-template'
import { confirmDiscard } from './dialog'
import { askNative } from './question-dialog'
import { registerGitHandlers } from './service'

export const registerGitIpc: RegisterDomain = (context) => {
  const dataFolder = app.getPath('userData')
  const { dispose } = registerGitHandlers(context, {
    environment: async () => (await getUserEnvironment()).env,
    confirm: (question) => confirmDiscard(context.window(), question),
    trashItem: (path) => shell.trashItem(path),
    ask: (question) => askNative(context.window(), question),
    writeClipboard: (text) => clipboard.writeText(text),
    showInFinder: finderShower(isHiddenTestRun(app, process.env), (path) =>
      shell.showItemInFolder(path),
    ),
    // The folders that the user knew before the template could be turned off keep it (IDE-193).
    commitTemplates: createCommitTemplates(join(dataFolder, 'commit-template-folders.json'), () => [
      ...rootsOfSavedProjects(join(dataFolder, 'recent-projects.json')),
      ...rootsOfSavedProjects(join(dataFolder, 'state.json')),
    ]),
  })
  // Closing a project ends what runs for it; quitting does not close projects.
  app.on('will-quit', dispose)
}
