// Where the language servers are, and that the packaged app gets all that they load.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  copyLanguageServers,
  installPlan,
  languageServerPackages,
} from '../../scripts/language-servers.mts'
import {
  resolveServerPaths,
  serverRoot,
  settingFor,
  vtslsSettings,
} from '../../src/main/language/servers'

const root = resolve(__dirname, '../..')

let box: string
beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'endurance-language-package-'))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

describe('the paths of the servers', () => {
  it('are found in this checkout', () => {
    const paths = resolveServerPaths(root)

    expect(existsSync(paths.vtslsBin)).toBe(true)
    expect(existsSync(paths.somesassBin)).toBe(true)
    expect(existsSync(paths.pyrightBin)).toBe(true)
    expect(existsSync(paths.vueServerBin)).toBe(true)
    expect(existsSync(join(paths.tsdk, 'tsserver.js'))).toBe(true)
    // tsserver looks the plugin up from here, in `node_modules/@vue/typescript-plugin`.
    expect(existsSync(join(paths.pluginLocation, 'node_modules/@vue/typescript-plugin'))).toBe(true)
  })

  it('are looked for next to the archive in a packaged app, not inside of it', () => {
    // Joined by the system's own separator (a Windows path has backslashes).
    expect(serverRoot(join('/A', 'Resources', 'app.asar'), true)).toBe(join('/A', 'Resources', 'language-servers'))
    expect(serverRoot('/work/endurance', false)).toBe('/work/endurance')
  })

  it('make vtsls run on our TypeScript, without the syntax server, and with aliases off', () => {
    const settings = vtslsSettings({
      vtslsBin: '/v.js',
      somesassBin: '/s',
      pyrightBin: '/p',
      vueServerBin: '/vue.js',
      pluginLocation: '/app',
      tsdk: '/ts/lib',
    })

    expect(settingFor(settings, 'vtsls.typescript.globalTsdk')).toBe('/ts/lib')
    expect(settingFor(settings, 'typescript.tsserver.useSyntaxServer')).toBe('never')
    expect(settingFor(settings, 'typescript.preferences.useAliasesForRenames')).toBe(false)
    // For `.vue` documents vtsls reads the `javascript` section.
    expect(settingFor(settings, 'javascript.preferences.useAliasesForRenames')).toBe(false)
    expect(settingFor(settings, 'vtsls.tsserver.globalPlugins')).toEqual([
      expect.objectContaining({ name: '@vue/typescript-plugin', location: '/app' }),
    ])
    expect(settingFor(settings, 'nothing.here')).toBeNull()
    expect(settingFor(settings, undefined)).toBe(settings)
  })
})

const manifestIn = (folder: string): { version: string; dependencies?: Record<string, string> } =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    version: string
    dependencies?: Record<string, string>
  }

/** The `node_modules` folders that code at `target` looks into, nearest first; `''` is the top. */
function lookupFolders(target: string): string[] {
  const parts = target.split('/node_modules/')
  const folders: string[] = [`${target}/node_modules`]
  for (let count = parts.length - 1; count > 0; count--) {
    folders.push(`${parts.slice(0, count).join('/node_modules/')}/node_modules`)
  }
  return [...folders, '']
}

describe('the servers in the app package', () => {
  it('has the packages that were asked for at the top, and TypeScript 6 only', () => {
    const plan = installPlan(root, languageServerPackages)

    for (const name of languageServerPackages) {
      expect(plan.find(({ target }) => target === name)).toBeDefined()
    }
    const typescripts = plan.filter(({ name }) => name === 'typescript')
    expect(typescripts.map(({ target, version }) => [target, version])).toEqual([
      ['typescript', '6.0.3'],
    ])
  })

  it('lets every package find each of its dependencies where Node looks', () => {
    const plan = installPlan(root, languageServerPackages)
    const at = new Map(plan.map((placement) => [placement.target, placement]))
    expect(plan.length).toBeGreaterThan(20)
    for (const owner of plan) {
      for (const name of Object.keys(manifestIn(owner.folder).dependencies ?? {})) {
        const found = lookupFolders(owner.target)
          .map((folder) => at.get(folder === '' ? name : `${folder}/${name}`))
          .find((placement) => placement !== undefined)
        expect(found, `${name} for ${owner.target}`).toBeDefined()
        // Not the version that it asks for in the range, but the one the checkout gave it.
        if (name !== 'typescript') {
          const wanted = resolveFrom(owner.folder, name)
          expect(found?.version, `${name} for ${owner.target}`).toBe(wanted)
        }
      }
    }
  })

  it('copies a vtsls and a Vue server that start, with everything they load', () => {
    const modules = join(box, 'node_modules')

    copyLanguageServers(root, modules)

    const versionOf = (script: string): { stdout: string; stderr: string } =>
      spawnSync(process.execPath, [join(modules, script), '--version'], {
        cwd: dirname(box),
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      })
    const vtsls = versionOf('@vtsls/language-server/bin/vtsls.js')
    expect(vtsls.stderr).toBe('')
    expect(vtsls.stdout).toContain('0.3.0')
    const vue = versionOf('@vue/language-server/bin/vue-language-server.js')
    expect(vue.stderr).toBe('')
    expect(vue.stdout).toContain('3.3.14')
    expect(existsSync(join(modules, 'typescript/lib/tsserver.js'))).toBe(true)
    expect(existsSync(join(modules, '@vue/typescript-plugin/package.json'))).toBe(true)
  }, 60_000)

  it('copies some-sass-language-server, which loads nothing but its own files', () => {
    const modules = join(box, 'node_modules')

    copyLanguageServers(root, modules)

    // The launcher runs the bundle in `dist/`, which `--version` does not touch.
    const bin = join(modules, 'some-sass-language-server/bin/some-sass-language-server')
    expect(existsSync(join(modules, 'some-sass-language-server/dist/node-main.js'))).toBe(true)
    expect(manifestIn(join(modules, 'some-sass-language-server')).dependencies).toBeUndefined()
    const run = spawnSync(process.execPath, [bin, '--version'], {
      cwd: dirname(box),
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    })
    expect(run.stdout.trim()).toBe('2.3.9')
  }, 60_000)

  it('copies pyright, a bundle that needs nothing but its own files (fsevents is optional)', () => {
    const modules = join(box, 'node_modules')

    const plan = copyLanguageServers(root, modules)

    const pyright = join(modules, 'pyright')
    expect(existsSync(join(pyright, 'dist/pyright-langserver.js'))).toBe(true)
    expect(existsSync(join(pyright, 'dist/typeshed-fallback/stdlib/builtins.pyi'))).toBe(true)
    expect(plan.some(({ name }) => name === 'fsevents')).toBe(false)
    const run = spawnSync(process.execPath, [join(pyright, 'index.js'), '--version'], {
      cwd: dirname(box),
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    })
    expect(run.stdout.trim()).toBe(`pyright ${manifestIn(pyright).version}`)
  }, 60_000)
})

/** The version of a package as the checkout resolves it from another package's folder. */
function resolveFrom(folder: string, name: string): string {
  const places = createRequire(join(folder, 'package.json')).resolve.paths(name) ?? []
  const place = places.find((each) => existsSync(join(each, name, 'package.json')))
  if (place === undefined) throw new Error(`${name} is not found from ${folder}`)
  return manifestIn(join(place, name)).version
}
