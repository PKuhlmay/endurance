import type { App } from 'electron'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Not "Endurance": that folder belongs to an older, unrelated app and must never be written to.
 *
 * `productName` in package.json has this name too, so that Electron's default is already right:
 * asking for userData before the path is set creates appData/<productName> on the spot, and other
 * default folders are named after it as well. The bundle itself is still called "Endurance".
 */
const dataFolderName = 'Endurance IDE'

/**
 * Points Electron's userData at the app's own folder, or at `ENDURANCE_USER_DATA`. Has to run
 * before the app is ready, and before anything else asks for userData.
 */
export function useDataFolder(app: Pick<App, 'getPath' | 'setPath'>, env: NodeJS.ProcessEnv): void {
  const folder = env.ENDURANCE_USER_DATA
    ? resolve(env.ENDURANCE_USER_DATA)
    : join(app.getPath('appData'), dataFolderName)
  // Electron wants the folder to exist.
  mkdirSync(folder, { recursive: true })
  app.setPath('userData', folder)
}
