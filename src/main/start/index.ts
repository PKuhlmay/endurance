import { app } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { askToTrust } from '../projects/dialog'
import { chooseCloneParent, chooseNewProjectFolder } from './dialog'
import { readBranch } from './git'
import { registerStartHandlers } from './ipc'
import { createRecentProjects } from './recent'

/** The start screen: recent projects, cloning, new projects. */
export const registerStartIpc: RegisterDomain = (context) => {
  const environment = async () => (await getUserEnvironment()).env
  const handlers = registerStartHandlers(context, {
    recent: createRecentProjects(join(app.getPath('userData'), 'recent-projects.json')),
    homeDir: homedir(),
    now: Date.now,
    readBranch: async (folder) => readBranch(folder, await environment()),
    environment,
    chooseCloneParent: () => chooseCloneParent(context.window()),
    chooseNewProject: () => chooseNewProjectFolder(context.window()),
    askTrust: (root) => askToTrust(context.window(), root),
  })
  // A clone must neither go on after the app nor leave half a folder behind.
  app.on('will-quit', () => handlers.dispose())
}
