// What installing and packaging have to do for node-pty, which runs outside of the Vite bundle.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** The only Mac the app is built for. */
const prebuild = join('prebuilds', 'darwin-arm64')

/**
 * node-pty 1.1.0 publishes its prebuilt `spawn-helper` without the execute bit. Without it,
 * every spawn fails with "posix_spawnp failed".
 */
export function makeSpawnHelperExecutable(packageFolder: string): void {
  const prebuilds = join(packageFolder, 'prebuilds')
  for (const name of readdirSync(prebuilds)) {
    const helper = join(prebuilds, name, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}

/** The files of node-pty that have to be executable code in the packaged app. */
export const nativeFiles = [join(prebuild, 'pty.node'), join(prebuild, 'spawn-helper')]

/** Copies what node-pty needs at run time into a folder of the app that is being packaged. */
export function copyNodePty(from: string, to: string): void {
  for (const file of nativeFiles) {
    if (!existsSync(join(from, file))) throw new Error(`node-pty lacks ${file} in ${from}`)
  }
  mkdirSync(join(to, prebuild), { recursive: true })
  for (const file of ['package.json', 'LICENSE', ...nativeFiles]) {
    cpSync(join(from, file), join(to, file))
  }
  cpSync(join(from, 'lib'), join(to, 'lib'), {
    recursive: true,
    filter: (source) => !source.endsWith('.map') && !source.endsWith('.test.js'),
  })
  makeSpawnHelperExecutable(to)
}
