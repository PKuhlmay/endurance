import { app, utilityProcess } from 'electron'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { onDidChangePath } from '../files/path-events'
import type { ServerLauncher } from './manager'
import { resolveServerPaths, serverRoot } from './servers'
import { registerLanguageHandlers } from './service'
import { UtilityServer } from './utility-process'

/**
 * A server that is a script runs in a utility process, through `server-host.js` (IDE-140): the
 * app's binary does not run a script as Node any more (the fuse `RunAsNode` is off in the packaged
 * app), and the tsserver that vtsls starts runs in a thread of the same process. A native server
 * (sourcekit-lsp) is run itself, with the plain environment of the user.
 */
const spawnServer: ServerLauncher = (spec, env) =>
  spec.native
    ? spawn(spec.script, spec.args, { cwd: spec.cwd, env, stdio: 'pipe' })
    : new UtilityServer(spec, env, {
        fork: (module, args, options) => utilityProcess.fork(module, args, options),
        host: join(__dirname, 'server-host.js'),
        platform: process.platform,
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
