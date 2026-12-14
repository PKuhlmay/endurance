// What the packaging and the install script both have to know about the app bundle.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

/** Name of the bundle, its executable and the menu bar. Not the data folder, see user-data.ts. */
export const bundleName = 'Endurance'

/** Our own identifier. The install script never replaces an app that has another one. */
export const bundleId = 'de.kuhlmay.endurance'

/** The identifier of the builds before the first signed release; the install script replaces them too. */
export const earlierBundleIds = ['local.endurance-ide.app']

/** Where `pnpm build` leaves the app. */
export const outputFolder = resolve(import.meta.dirname, '../dist')

/** The system and architecture the app is built on, and for: nothing is built across. */
export const buildPlatform = process.platform
export const buildArch = process.arch

/** What @electron/packager makes: a folder with the app, `Endurance.app` inside of it on a Mac. */
export const packagerFolder = join(outputFolder, `${bundleName}-${buildPlatform}-${buildArch}`)
export const builtApp =
  buildPlatform === 'darwin' ? join(packagerFolder, `${bundleName}.app`) : packagerFolder

/** The folder with `app.asar`, the unpacked modules and the licenses. */
export const resourcesOf = (app: string): string =>
  buildPlatform === 'darwin' ? join(app, 'Contents', 'Resources') : join(app, 'resources')

/** The binary that starts the app, also the one that runs the language servers as Node. */
export const executableOf = (app: string): string =>
  buildPlatform === 'darwin'
    ? join(app, 'Contents', 'MacOS', bundleName)
    : join(app, buildPlatform === 'win32' ? `${bundleName}.exe` : bundleName)

/**
 * The environment for running the packaged or the downloaded Electron as plain Node, with as
 * little else as the system needs: Windows starts nothing without its own variables.
 */
export const nodeEnvironment = (): NodeJS.ProcessEnv =>
  buildPlatform === 'win32'
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : { ELECTRON_RUN_AS_NODE: '1', PATH: '/usr/bin:/bin' }

/** The identifier in the Info.plist of a bundle, or null if there is none to read. */
export function readBundleId(bundle: string): string | null {
  try {
    return execFileSync(
      'plutil',
      ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(bundle, 'Contents', 'Info.plist')],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
  } catch {
    return null
  }
}
