// What installing and packaging have to do for the language servers, which run outside of the
// Vite bundle: vtsls and the Vue server are started as programs, and vtsls loads TypeScript and
// the Vue plugin by name.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { nodeEnvironment, resourcesOf } from './app-bundle.mts'

/** What the main process names. Their own dependencies come along (`installPlan`). */
export const languageServerPackages = [
  '@vtsls/language-server',
  'typescript',
  '@vue/typescript-plugin',
  // A bundle without dependencies.
  'some-sass-language-server',
  // A bundle that has its own typeshed; `fsevents` is optional and left out.
  'pyright',
  '@vue/language-server',
] as const

interface Manifest {
  name: string
  version: string
  dependencies?: Record<string, string>
}

export interface FoundPackage {
  name: string
  version: string
  /** The real folder, not the link that pnpm puts into `node_modules`. */
  folder: string
}

export interface Placement extends FoundPackage {
  /** Where it goes below `node_modules`: `name`, or `outer/node_modules/name` if it has to nest. */
  target: string
}

const manifestOf = (folder: string): Manifest =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Manifest

/** The package `name` as code in `from` finds it, the way Node looks it up. */
function find(name: string, from: string): FoundPackage {
  const lookup = createRequire(join(from, 'package.json')).resolve.paths(name) ?? []
  for (const place of lookup) {
    const folder = join(place, name)
    if (existsSync(join(folder, 'package.json'))) {
      const real = realpathSync(folder)
      return { name, version: manifestOf(real).version, folder: real }
    }
  }
  throw new Error(`Cannot find ${name} from ${from}`)
}

/**
 * Where each package goes, so that every one finds its `dependencies` there, all the way down,
 * as Node looks them up: in its own `node_modules`, then in the ones around it. A package goes
 * to the top level unless another version of it is in the way, then it nests below the package
 * that needs it. The packages that are asked for always take the top level, and serve everyone:
 * vtsls depends on TypeScript 5.9 for the version it falls back to, which the TypeScript 6 of
 * the app stands in for. That is the one its settings select anyway.
 */
export function installPlan(root: string, names: readonly string[]): Placement[] {
  const asked = new Map(names.map((name) => [name, find(name, root)]))
  const placed = new Map<string, Placement>()
  /** The `node_modules` folders around a package, nearest first. `''` is the top level. */
  const queue: { package: Placement; around: string[] }[] = []

  const place = (found: FoundPackage, target: string, around: string[]): void => {
    const placement = { ...found, target }
    placed.set(target, placement)
    queue.push({ package: placement, around })
  }
  for (const found of asked.values()) place(found, found.name, [''])

  for (let next = queue.shift(); next; next = queue.shift()) {
    const { package: owner, around } = next
    const own = `${owner.target}/node_modules`
    for (const name of Object.keys(manifestOf(owner.folder).dependencies ?? {})) {
      const needed = asked.get(name) ?? find(name, owner.folder)
      const folders = [own, ...around]
      // The targets are written with "/" on every system, so they are joined that way too.
      const nearest = folders.find((folder) => placed.has(posix.join(folder, name)))
      const there = nearest === undefined ? undefined : placed.get(posix.join(nearest, name))
      if (there?.version === needed.version) continue
      // Nothing in the way: the top level. Otherwise the wrong version is, so nest below.
      if (there === undefined) place(needed, name, [''])
      else place(needed, posix.join(own, name), folders)
    }
  }
  return [...placed.values()]
}

/**
 * Copies packages and their dependencies into the `node_modules` folder of an app: the servers,
 * and with them what else the main process imports (`extra`, IDE-188: electron-updater). One
 * plan for all of them, so that two packages that need the same dependency share it.
 */
export function copyLanguageServers(
  root: string,
  nodeModules: string,
  extra: readonly string[] = [],
): Placement[] {
  const plan = installPlan(root, [...languageServerPackages, ...extra])
  for (const { target, folder } of plan) {
    const to = join(nodeModules, target)
    mkdirSync(dirname(to), { recursive: true })
    cpSync(folder, to, {
      recursive: true,
      dereference: true,
      // pnpm's links to the dependencies of a package; the plan places those on its own.
      filter: (source) => source !== join(folder, 'node_modules') && !source.endsWith('.map'),
    })
  }
  return plan
}

/** Where the packaged app has its servers: outside of the archive, which Node cannot read. */
export const unpackedModules = (bundle: string): string =>
  join(resourcesOf(bundle), 'app.asar.unpacked/node_modules')

/**
 * Throws unless the packaged app can start vtsls, the Vue server, some-sass-language-server and pyright:
 * the files are there, and the app binary runs a script as Node (the fuse for that is on, see
 * package-app.mts). Each prints its version and ends.
 */
export function verifyPackagedLanguageServers(bundle: string, executable: string): void {
  const modules = unpackedModules(bundle)
  const files = [
    'typescript/lib/tsserver.js',
    '@vue/typescript-plugin/package.json',
    'some-sass-language-server/dist/node-main.js',
    'pyright/dist/pyright-langserver.js',
    'pyright/langserver.index.js',
  ]
  for (const file of files) {
    if (!existsSync(join(modules, file))) throw new Error(`The packaged app lacks ${file}`)
  }
  for (const [name, script] of [
    ['@vtsls/language-server', 'bin/vtsls.js'],
    ['@vue/language-server', 'bin/vue-language-server.js'],
  ] as const) {
    const output = execFileSync(executable, [join(modules, name, script), '--version'], {
      env: nodeEnvironment(),
      timeout: 30_000,
    }).toString()
    const expected = manifestOf(join(modules, name)).version
    if (!output.includes(expected)) {
      throw new Error(`The packaged app runs ${name} as ${JSON.stringify(output)}, not ${expected}`)
    }
  }
  const somesass = join(modules, 'some-sass-language-server')
  const somesassOutput = execFileSync(executable, [join(somesass, 'bin/some-sass-language-server'), '--version'], {
    env: nodeEnvironment(),
    timeout: 30_000,
  }).toString()
  if (!somesassOutput.includes(manifestOf(somesass).version)) {
    throw new Error(`The packaged app runs some-sass-language-server as ${JSON.stringify(somesassOutput)}`)
  }
  // `pyright-langserver` has no `--version`; the command line tool of the same package has.
  const pyright = join(modules, 'pyright')
  const pyrightOutput = execFileSync(executable, [join(pyright, 'index.js'), '--version'], {
    env: nodeEnvironment(),
    timeout: 30_000,
  }).toString()
  if (!pyrightOutput.includes(manifestOf(pyright).version)) {
    throw new Error(`The packaged app runs pyright as ${JSON.stringify(pyrightOutput)}`)
  }
}
