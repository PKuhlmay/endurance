import { app } from 'electron'
import { spawn } from 'node:child_process'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { onDidChangePath } from '../files/path-events'
import type { ServerLauncher } from './manager'
import { resolveServerPaths, serverRoot } from './servers'
import { registerLanguageHandlers } from './service'

/**
 * Node, as the Electron binary can be: it is what runs the servers, and they start further
 * processes the same way (tsserver). The packaged app has to leave this on (`package-app.mts`).
 * A native server (sourcekit-lsp) is run itself, with the plain environment of the user.
 */
const spawnServer: ServerLauncher = (spec, env) =>
  spec.native
    ? spawn(spec.script, spec.args, { cwd: spec.cwd, env, stdio: 'pipe' })
    : spawn(process.execPath, [spec.script, ...spec.args], {
        cwd: spec.cwd,
        env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'pipe',
      })

/**
 * The language servers of the projects, started on the first file that one of them understands
 * and ended with the project.
 */
export const registerLanguageIpc: RegisterDomain = (context) => {
  const manager = registerLanguageHandlers(context, {
    paths: () => resolveServerPaths(serverRoot(app.getAppPath(), app.isPackaged)),
    environment: async () => (await getUserEnvironment()).env,
    launch: spawnServer,
    fileEvents: onDidChangePath,
  })
  // Closing a project ends its servers; quitting does not close projects.
  app.on('will-quit', () => manager.killAll())
}
