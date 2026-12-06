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
export const builtApp = join(outputFolder, `${bundleName}-darwin-arm64`, `${bundleName}.app`)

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
