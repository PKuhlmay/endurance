import type { App } from 'electron'
import { chmodSync, mkdirSync } from 'node:fs'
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
export function useDataFolder(
  app: Pick<App, 'getPath' | 'setPath'>,
  env: NodeJS.ProcessEnv,
  chmod: (folder: string, mode: number) => void = chmodSync,
): void {
  const folder = env.ENDURANCE_USER_DATA
    ? resolve(env.ENDURANCE_USER_DATA)
    : join(app.getPath('appData'), dataFolderName)
  // Electron wants the folder to exist. What is in it (the Jira account, the open projects and
  // their paths) is for the user alone, also in a folder that an older version made open to
  // others (IDE-142). Where the mode cannot be changed (a share, a folder of another user,
  // Windows), the app goes on with it.
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  try {
    chmod(folder, 0o700)
  } catch (error) {
    console.error(error)
  }
  app.setPath('userData', folder)
}
