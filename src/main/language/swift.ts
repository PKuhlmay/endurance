/**
 * What the Swift server (sourcekit-lsp from the installed Xcode) needs from the app, and that
 * the Node servers do not: the program itself, and the folder of the package.
 */
import { execFile } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileChangeType, type WatchedFileChange } from './scss'
import { LanguageSetupError, type Prepared } from './prepare'
import type { LaunchSpec } from './servers'
import { findOnPath, type Platform } from '../platform'
import { pathOfFileUri } from '../../shared/paths'
import type { LocalizedText } from '../../shared/i18n'
import {
  buildServerTool,
  foldersOfFile,
  foreignBuildServerNotice,
  foreignBuildServers,
  prepareXcodeProject,
  type XcodeProject,
} from './xcode'

/** How far below the project folder a package is looked for: `ios/Packages/Core` is level 3. */
const maxDepth = 3

/** Folders that hold other people's packages, or build output, and never the project's own. */
const skippedFolders: ReadonlySet<string> = new Set(['node_modules', 'Pods', 'Carthage', 'DerivedData'])

const hasManifest = (folder: string): boolean => {
  try {
    return statSync(join(folder, 'Package.swift')).isFile()
  } catch {
    return false
  }
}

/** An Xcode project or workspace is a folder, but what is in it is Xcode's, not the project's. */
const isXcodeBundle = (name: string): boolean => /\.(xcodeproj|xcworkspace)$/.test(name)

/** The folders directly inside `folder` that a package can be in, by name. */
function subfolders(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          !skippedFolders.has(entry.name) &&
          !isXcodeBundle(entry.name),
      )
      .map((entry) => join(folder, entry.name))
      .sort()
  } catch {
    return []
  }
}

/**
 * The folder with the `Package.swift` of a project: the project folder if it has one, otherwise
 * the nearest one below it (level by level, by name within a level). Never a folder above the
 * project: its files would lie outside what the IDE opens and renames. Null if the project has
 * no package, for example an Xcode project.
 */
export function findPackageRoot(projectRoot: string): string | null {
  let level = [projectRoot]
  for (let depth = 0; depth <= maxDepth && level.length > 0; depth += 1) {
    const found = level.find(hasManifest)
    if (found !== undefined) return found
    level = level.flatMap(subfolders)
  }
  return null
}

export type SwiftProject = { kind: 'package'; folder: string } | ({ kind: 'xcode' } & XcodeProject)

/** The `.xcodeproj` in a folder, the first by name if there are several. */
function xcodeProjectIn(folder: string, platform: Platform): string | undefined {
  // Xcode projects are a Mac feature: elsewhere there is no Xcode to build them, so none is found.
  if (platform !== 'darwin') return undefined
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.endsWith('.xcodeproj'))
      .map((entry) => entry.name)
      .sort()[0]
  } catch {
    return undefined
  }
}

/**
 * What kind of Swift project this is, and where: the nearest folder (as for `findPackageRoot`)
 * that has a `Package.swift` or an `.xcodeproj`. In one folder the package wins. The nearest
 * wins over a deeper one, so an app with its local packages three levels down (`ios/Packages/Core`)
 * is the Xcode project in `ios`, not the package. Null if there is neither.
 */
export function findSwiftProject(projectRoot: string, platform: Platform = 'darwin'): SwiftProject | null {
  let level = [projectRoot]
  for (let depth = 0; depth <= maxDepth && level.length > 0; depth += 1) {
    for (const folder of level) {
      if (hasManifest(folder)) return { kind: 'package', folder }
      const project = xcodeProjectIn(folder, platform)
      if (project !== undefined) return { kind: 'xcode', folder, project }
    }
    level = level.flatMap(subfolders)
  }
  return null
}

export interface RunOptions {
  /** The folder the program runs in; the folder of the app if not set. */
  cwd?: string
  /** How long it may take; 15 s if not set. */
  timeoutMs?: number
}

/** Runs a program and resolves with what it printed. Rejects with its first line of error output. */
export type RunTool = (
  file: string,
  args: string[],
  env: Readonly<Record<string, string | undefined>>,
  options?: RunOptions,
) => Promise<string>

export const runTool: RunTool = (file, args, env, options = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { env: { ...env }, cwd: options.cwd, timeout: options.timeoutMs ?? 15_000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.trim().split('\n')[0] || error.message))
        else resolve(stdout)
      },
    )
  })

/**
 * The sourcekit-lsp of the Xcode that is selected, asked at every start so that a changed or
 * newly installed Xcode is noticed. Rejects with a message that names Xcode if there is none.
 * `xcode-select -p` goes first: without a developer folder `xcrun` opens a dialog that offers
 * to install the command line tools, which the user did not ask for. `DEVELOPER_DIR` in the
 * environment replaces the selection, so then `xcrun` is asked directly.
 */
export async function findSourcekitLsp(
  env: Readonly<Record<string, string | undefined>>,
  run: RunTool = runTool,
  platform: Platform = 'darwin',
): Promise<string> {
  // Only a Mac has Xcode. Elsewhere the Swift toolchain puts sourcekit-lsp on the PATH.
  if (platform !== 'darwin') {
    const found = findOnPath('sourcekit-lsp', env.PATH, undefined, platform)
    if (found === null) throw new Error('sourcekit-lsp not found in the PATH (it comes with the Swift toolchain)')
    return found
  }
  try {
    if (!env.DEVELOPER_DIR) await run('/usr/bin/xcode-select', ['-p'], env)
    const found = (await run('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], env)).trim()
    if (found === '') throw new Error('xcrun printed nothing')
    return found
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`sourcekit-lsp not found, Xcode is needed (xcrun --find sourcekit-lsp: ${reason})`, {
      cause: error,
    })
  }
}

const ignoredFolders: ReadonlySet<string> = new Set([
  '.build',
  '.git',
  '.swiftpm',
  'node_modules',
  'Pods',
  'Carthage',
  'DerivedData',
])

/** Whether a change to this path (relative to the project) can matter to sourcekit-lsp. */
export function isSwiftPath(relative: string): boolean {
  const parts = relative.split('/')
  const name = parts.at(-1) ?? ''
  if (!/\.swift$/i.test(name) && name !== 'Package.resolved') return false
  return !parts.slice(0, -1).some((part) => ignoredFolders.has(part))
}

export interface SwiftFilesForwarder {
  /** One event of the file watcher of a project, with the path relative to the project. */
  onPath(projectId: string, relative: string | null): void
  close(): void
}

export interface SwiftForwarderOptions {
  /** Whether the Swift server of the project runs. Nothing is read for a project without. */
  isActive(projectId: string): boolean
  projectRoot(projectId: string): string | undefined
  send(projectId: string, changes: WatchedFileChange[]): void
  /** Quiet time before the events of a burst are looked at. */
  delayMs?: number
  /** The file at a path, or null if there is none. */
  look?(path: string): Promise<{ birthtimeMs: number } | null>
  now?(): number
}

/** A file younger than this counts as new, not as changed. */
const newFileMs = 2000

const lookAtFile = (path: string): Promise<{ birthtimeMs: number } | null> =>
  stat(path).then(
    (stats) => (stats.isFile() ? stats : null),
    () => null,
  )

/**
 * sourcekit-lsp asks the client to watch the project (`workspace/didChangeWatchedFiles`) and
 * hears nothing of what happens on disk otherwise: a file that changes while it is closed
 * stays as it was in diagnostics and usages (measured: nothing changed in 8 s; the message
 * brought the new error at once). The file tree's watcher hands its events here. They name a
 * path, not what happened, so the file system decides: gone is `deleted`. A file that was made
 * a moment ago is `created`, which a new file needs (as `changed`, it was not part of the
 * package: measured, `Cannot find 'extra' in scope`), and any other is `changed`. An editor
 * that saves by writing a new file and renaming it also looks new; the cost of that is that
 * the server reads the package again, not a wrong answer.
 */
export function createSwiftFilesForwarder(options: SwiftForwarderOptions): SwiftFilesForwarder {
  const { delayMs = 150, look = lookAtFile, now = Date.now } = options
  const pending = new Map<string, Set<string>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The flush that runs or ran last: the next one starts after it, so that the messages keep their order. */
  let flushing: Promise<void> = Promise.resolve()

  async function flush(): Promise<void> {
    const batches = [...pending]
    pending.clear()
    for (const [projectId, paths] of batches) {
      const root = options.projectRoot(projectId)
      if (root === undefined || !options.isActive(projectId)) continue
      const changes = await Promise.all(
        [...paths].map(async (relative): Promise<WatchedFileChange> => {
          const path = join(root, relative)
          const uri = pathToFileURL(path).href
          const file = await look(path)
          if (file === null) return { uri, type: fileChangeType.deleted }
          return { uri, type: now() - file.birthtimeMs < newFileMs ? fileChangeType.created : fileChangeType.changed }
        }),
      )
      options.send(projectId, changes)
    }
  }

  return {
    onPath(projectId, relative) {
      if (relative === null || !isSwiftPath(relative) || !options.isActive(projectId)) return
      const paths = pending.get(projectId)
      if (paths) paths.add(relative)
      else pending.set(projectId, new Set([relative]))
      timer ??= setTimeout(() => {
        timer = undefined
        flushing = flushing.then(flush).catch(() => undefined)
      }, delayMs)
    },
    close() {
      clearTimeout(timer)
      timer = undefined
      pending.clear()
    },
  }
}

/**
 * sourcekit-lsp is a native program: it is run itself, not as a script of Node. It is started
 * on the project folder like the other servers and finds the packages below it by itself (a
 * package three levels down worked, with its `.build` there). The check for a package is the
 * app's: a project with neither a package nor an Xcode project gets no server, and the start
 * fails with that reason. An Xcode project is prepared by `prepareSwift` before this runs.
 * Throws if the project is neither or the program was not looked up.
 */
export function swiftLaunchSpec(projectRoot: string, program: string | undefined): LaunchSpec {
  if (findSwiftProject(projectRoot) === null) {
    throw new Error(`no Package.swift or .xcodeproj in ${projectRoot} or the folders below it`)
  }
  if (program === undefined) throw new Error('the path of sourcekit-lsp is not known')
  // It asks `workspace/configuration` for nothing it cannot do without: `null` is its default.
  return { label: 'swift', script: program, native: true, args: [], cwd: projectRoot, settings: {} }
}

/**
 * What the Swift server needs before it starts: nothing for a package; for an Xcode project the
 * build server that tells sourcekit-lsp the compiler flags (`xcode.ts`). Throws if the project
 * is neither, or if the Xcode project cannot be prepared (`LanguageSetupError`).
 */
export async function prepareSwift(
  projectRoot: string,
  env: Readonly<Record<string, string | undefined>>,
  run: RunTool = runTool,
  platform: Platform = 'darwin',
): Promise<Prepared | undefined> {
  const found = findSwiftProject(projectRoot, platform)
  if (found === null) {
    throw new Error(`no Package.swift or .xcodeproj in ${projectRoot} or the folders below it`)
  }
  // sourcekit-lsp starts what a `buildServer.json` or `.bsp/*.json` in its folder names, also
  // for a plain package. Only the user's own xcode-build-server may be started that way (IDE-132).
  const foreign = await foreignBuildServers([projectRoot, found.folder], env)
  if (foreign.length > 0) {
    throw new LanguageSetupError(
      `not started: ${foreign.join(', ')} names a program other than ${buildServerTool}`,
      foreignBuildServerNotice,
    )
  }
  if (found.kind === 'package') return undefined
  return prepareXcodeProject(found, env, run)
}

/**
 * The check before a Swift file is opened in sourcekit-lsp (IDE-132). The server opens an
 * implicit workspace for a folder between the file and the project that has a build server
 * file, which `prepareSwift` does not see: it looks at the project folder and the folder of the
 * package only. So the folders of the file are looked at here, every time, which also catches a
 * file that appeared after the start. Null if the file may be opened; otherwise why not.
 */
export async function refuseSwiftDocument(
  projectRoot: string,
  env: Readonly<Record<string, string | undefined>>,
  uri: string,
): Promise<{ reason: string; notice: LocalizedText } | null> {
  const path = pathOfFileUri(uri)
  if (path === null) return null
  const foreign = await foreignBuildServers(await foldersOfFile(projectRoot, path), env)
  if (foreign.length === 0) return null
  return {
    reason: `not opened: ${foreign.join(', ')} names a program other than ${buildServerTool}`,
    notice: foreignBuildServerNotice,
  }
}
