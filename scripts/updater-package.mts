// What packaging has to do for electron-updater (IDE-188). The main process imports it, and
// electron-vite leaves everything in `dependencies` external, so it and all it needs have to be
// in the app by hand: copied below `node_modules` with the language servers (language-servers.mts
// lays them out), unpacked like them.
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nodeEnvironment, resourcesOf } from './app-bundle.mts'
import { unpackedModules } from './language-servers.mts'

/** The package the main process imports. Its dependencies come along. */
export const updaterPackages = ['electron-updater'] as const

/**
 * The text of `app-update.yml`, which electron-updater reads from the Resources folder before it
 * downloads (for the name of its cache folder), also when the feed is set in code. electron-builder
 * writes it, @electron/packager does not; without it every download of an installed app failed
 * with ENOENT (found by scripts/update-run.mts, IDE-201). Names the same repository as
 * `releaseFeed` in src/main/update/rules.ts (a unit test keeps them equal).
 */
export function updateConfigText(repositoryUrl: string): string {
  const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(repositoryUrl)
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new Error(`"${repositoryUrl}" is not the URL of a GitHub repository.`)
  }
  return [
    'provider: github',
    `owner: ${match[1]}`,
    `repo: ${match[2]}`,
    'updaterCacheDirName: endurance-updater',
    '',
  ].join('\n')
}

/** Writes `app-update.yml` into the Resources folder; part of what the signature seals. */
export function writeUpdateConfig(resources: string, repositoryUrl: string): void {
  writeFileSync(join(resources, 'app-update.yml'), updateConfigText(repositoryUrl))
}

/**
 * Throws unless the packaged app can load electron-updater with the updaters of all three
 * systems and the provider for GitHub: the app binary runs a script as Node and requires them,
 * so a dependency that is missing in the bundle shows up here and not at the first update check.
 */
export function verifyPackagedUpdater(bundle: string, executable: string): void {
  const modules = unpackedModules(bundle)
  const updater = join(modules, 'electron-updater')
  if (!existsSync(join(updater, 'out', 'main.js'))) throw new Error('The packaged app lacks electron-updater')
  if (!existsSync(join(resourcesOf(bundle), 'app-update.yml'))) {
    throw new Error('The packaged app lacks app-update.yml; electron-updater cannot download without it')
  }
  const script = [
    `const base = ${JSON.stringify(join(updater, 'out'))}`,
    "const names = ['main', 'MacUpdater', 'NsisUpdater', 'AppImageUpdater', 'providers/GitHubProvider']",
    'for (const name of names) require(base + "/" + name)',
    "console.log('electron-updater ok')",
  ].join(';')
  const output = execFileSync(executable, ['-e', script], {
    env: nodeEnvironment(),
    timeout: 30_000,
  }).toString()
  if (!output.includes('electron-updater ok')) {
    throw new Error(`The packaged app cannot load electron-updater: ${JSON.stringify(output)}`)
  }
}
