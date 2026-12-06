import { app } from 'electron'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { registerSearchHandlers } from './service'

/** Quick open and the search in a project, both with the installed ripgrep. */
export const registerSearchIpc: RegisterDomain = (context) => {
  const dispose = registerSearchHandlers(context, {
    environment: async () => (await getUserEnvironment()).env,
  })
  // Closing a project ends its searches; quitting does not close projects.
  app.on('will-quit', dispose)
}
