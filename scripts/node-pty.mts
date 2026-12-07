// What installing and packaging have to do for node-pty, which runs outside of the Vite bundle.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildArch, buildPlatform } from './app-bundle.mts'

/**
 * node-pty ships prebuilds for macOS and Windows. For Linux its install script compiles the module
 * into `build/Release` (pnpm-workspace.yaml allows that), so the native files come from there.
 */
const prebuild = join('prebuilds', `${buildPlatform}-${buildArch}`)

/** The files of node-pty that have to be executable code in the packaged app. */
export const nativeFiles =
  buildPlatform === 'linux'
    ? [join('build', 'Release', 'pty.node')]
    : [join(prebuild, 'pty.node'), join(prebuild, 'spawn-helper')]

/**
 * node-pty 1.1.0 publishes its prebuilt `spawn-helper` without the execute bit. Without it,
 * every spawn fails with "posix_spawnp failed".
 */
export function makeSpawnHelperExecutable(packageFolder: string): void {
  const prebuilds = join(packageFolder, 'prebuilds')
  if (!existsSync(prebuilds)) return
  for (const name of readdirSync(prebuilds)) {
    const helper = join(prebuilds, name, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}

/** Copies what node-pty needs at run time into a folder of the app that is being packaged. */
export function copyNodePty(from: string, to: string): void {
  for (const file of nativeFiles) {
    if (!existsSync(join(from, file))) throw new Error(`node-pty lacks ${file} in ${from}`)
  }
  for (const file of ['package.json', 'LICENSE', ...nativeFiles]) {
    mkdirSync(join(to, file, '..'), { recursive: true })
    cpSync(join(from, file), join(to, file))
  }
  cpSync(join(from, 'lib'), join(to, 'lib'), {
    recursive: true,
    filter: (source) => !source.endsWith('.map') && !source.endsWith('.test.js'),
  })
  makeSpawnHelperExecutable(to)
}
