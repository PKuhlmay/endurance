// What the packaging and the install script both have to know about the app bundle.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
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

/** The folder with `app.asar`, the unpacked node-pty, the language servers and the licenses. */
export const resourcesOf = (app: string): string =>
  buildPlatform === 'darwin' ? join(app, 'Contents', 'Resources') : join(app, 'resources')

/** The binary that starts the app. */
export const executableOf = (app: string): string =>
  buildPlatform === 'darwin'
    ? join(app, 'Contents', 'MacOS', bundleName)
    : join(app, buildPlatform === 'win32' ? `${bundleName}.exe` : bundleName)

/**
 * The Electron of this checkout, which is the version of the packaged app, as a program that runs
 * scripts as plain Node (`nodeEnvironment`). The packaged binary cannot: its fuse `RunAsNode` is
 * off (IDE-140). The checks of the package use this one on the files of the package, which reads
 * `app.asar` like the app does.
 */
export const checkoutElectron = (): string =>
  createRequire(import.meta.url)('electron') as unknown as string

/**
 * The environment for running the Electron of the checkout (`checkoutElectron`) as plain Node,
 * with as little else as the system needs: Windows starts nothing without its own variables.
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
