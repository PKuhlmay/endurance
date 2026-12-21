// What installing and packaging have to do for node-pty, which runs outside of the Vite bundle.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildArch, buildPlatform } from './app-bundle.mts'

/**
 * The files of node-pty that have to be executable code in the packaged app. node-pty ships
 * prebuilds for macOS and Windows. For Linux its install script compiles the module into
 * `build/Release` (pnpm-workspace.yaml allows that), so the native file comes from there.
 */
export function nativeFilesOf(platform: string, arch: string): string[] {
  if (platform === 'linux') return [join('build', 'Release', 'pty.node')]
  const names =
    platform === 'win32'
      ? [
          // ConPTY, and winpty as node-pty's way for a Windows without it.
          'pty.node',
          'conpty.node',
          'conpty_console_list.node',
          'winpty-agent.exe',
          'winpty.dll',
          join('conpty', 'conpty.dll'),
          join('conpty', 'OpenConsole.exe'),
        ]
      : ['pty.node', 'spawn-helper']
  return names.map((name) => join('prebuilds', `${platform}-${arch}`, name))
}

export const nativeFiles = nativeFilesOf(buildPlatform, buildArch)

/**
 * What the packager leaves outside of `app.asar`: the folders that hold only the native files.
 * The JavaScript of node-pty stays inside, where the integrity fuse seals it (IDE-140).
 */
export const unpackedPattern = '**/node_modules/node-pty/{build,prebuilds}/**'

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
export function copyNodePty(
  from: string,
  to: string,
  platform: string = buildPlatform,
  arch: string = buildArch,
): void {
  const files = nativeFilesOf(platform, arch)
  for (const file of files) {
    if (!existsSync(join(from, file))) throw new Error(`node-pty lacks ${file} in ${from}`)
  }
  for (const file of ['package.json', 'LICENSE', ...files]) {
    mkdirSync(join(to, file, '..'), { recursive: true })
    cpSync(join(from, file), join(to, file))
  }
  cpSync(join(from, 'lib'), join(to, 'lib'), {
    recursive: true,
    filter: (source) => !source.endsWith('.map') && !source.endsWith('.test.js'),
  })
  makeSpawnHelperExecutable(to)
}
