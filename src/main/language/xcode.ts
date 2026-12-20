/**
 * Xcode projects (`.xcodeproj`) for the Swift server (IDE-47). sourcekit-lsp only knows Swift
 * packages. For an Xcode project it needs a build server that tells it the compiler flags of the
 * files: xcode-build-server (Homebrew, `brew install xcode-build-server`). It is configured by a
 * `buildServer.json` in the folder of the project, which sourcekit-lsp finds by itself, and it
 * reads the flags from the logs that a build of the scheme wrote into DerivedData. Endurance does
 * not build: it notices that a build is done and starts sourcekit-lsp again, which does not see
 * a build that is made while it runs.
 */
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import { message } from '../../shared/i18n'
import { gitEnvironment } from '../start/git'
import { LanguageSetupError, type Prepared } from './prepare'
import type { RunTool } from './swift'

export interface XcodeProject {
  /** The folder with the `.xcodeproj`; `buildServer.json` goes here. */
  folder: string
  /** The name of the `.xcodeproj` folder. */
  project: string
}

type Env = Readonly<Record<string, string | undefined>>

export const buildServerFile = 'buildServer.json'
export const buildServerTool = 'xcode-build-server'

export const noBuildNotice = message('language.xcode.noBuild')
export const foreignBuildServerNotice = message('language.xcode.foreignBuildServer')
export const missingToolNotice = message('language.xcode.missingTool')

/** Listing schemes and writing the configuration may resolve packages, which can take a while. */
const toolTimeoutMs = 60_000

/** The first executable file with this name in the `PATH` of `env`, or null. */
export function findOnPath(name: string, env: Env): string | null {
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    if (folder === '') continue
    const file = join(folder, name)
    try {
      if (!statSync(file).isFile()) continue
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // Not here.
    }
  }
  return null
}

/**
 * The scheme that buildServer.json is written for: the one that is named like the project, else
 * the first of the list (that is the order of `xcodebuild -list`, alphabetical). The build
 * server reads the build of this scheme only, so an app that builds another scheme than this one
 * is rebound by deleting `buildServer.json`. Null if there is none.
 */
export function pickScheme(schemes: string[], projectName: string): string | null {
  return schemes.find((scheme) => scheme === projectName) ?? schemes[0] ?? null
}

/** The folder of DerivedData that buildServer.json binds to, or null if it names none. */
export function buildRootOf(json: string): string | null {
  try {
    const { build_root: root } = JSON.parse(json) as { build_root?: unknown }
    return typeof root === 'string' && root !== '' ? root : null
  } catch {
    return null
  }
}

/**
 * A mark that changes with every build: when the log index of the builds was written last (a
 * build, whether from Xcode or `xcodebuild`, writes its log and this index when it is done, not
 * before: measured). Null if no build has been made in that folder.
 */
export async function buildState(buildRoot: string): Promise<string | null> {
  try {
    const { mtimeMs, size } = await stat(join(buildRoot, 'Logs', 'Build', 'LogStoreManifest.plist'))
    return `${mtimeMs}:${size}`
  } catch {
    return null
  }
}

/** More than any build server file: `argv` and a few paths. */
const maxBuildServerBytes = 64 * 1024

/** The files that sourcekit-lsp starts a build server from: `buildServer.json` and `.bsp/*.json`. */
async function buildServerFilesIn(folder: string): Promise<string[]> {
  const bsp = join(folder, '.bsp')
  const inBsp = await readdir(bsp).catch(() => [])
  return [
    join(folder, buildServerFile),
    ...inBsp.filter((name) => name.endsWith('.json')).map((name) => join(bsp, name)),
  ]
}

/**
 * Whether a build server file starts nothing but the `xcode-build-server` that the user has
 * installed: its `argv[0]` is the path of that program (or of a link to it). A bare name is not
 * enough: sourcekit-lsp does not look it up on the PATH but next to the file (measured with a
 * project that ships an executable of that name), so it would run the project's own. A file of
 * the project that names another program would have sourcekit-lsp run it as soon as the first
 * Swift file is open (IDE-132). A file that cannot be understood counts as not.
 */
async function startsOnlyOurTool(file: string, env: Env): Promise<boolean> {
  const tool = findOnPath(buildServerTool, env)
  try {
    const found = await stat(file)
    // The one that is not there is no file for sourcekit-lsp either.
    if (!found.isFile() || found.size > maxBuildServerBytes) return false
    const { argv } = JSON.parse(await readFile(file, 'utf8')) as { argv?: unknown }
    const [program] = Array.isArray(argv) ? (argv as unknown[]) : []
    if (typeof program !== 'string' || tool === null || !isAbsolute(program)) return false
    return (await realpath(program)) === (await realpath(tool))
  } catch {
    return false
  }
}

/**
 * The build server files in these folders that Endurance has not written, or that name another
 * program than the user's `xcode-build-server`. Empty if there are none.
 */
export async function foreignBuildServers(folders: readonly string[], env: Env): Promise<string[]> {
  const foreign: string[] = []
  for (const file of new Set((await Promise.all(folders.map(buildServerFilesIn))).flat())) {
    // Not there: nothing to start.
    if (!(await lstat(file).then(() => true, () => false))) continue
    if (!(await startsOnlyOurTool(file, env))) foreign.push(file)
  }
  return foreign
}

/**
 * The folders sourcekit-lsp may take a build server file from for this file: the folder of the
 * file and every one above it up to the project folder (measured: it opens an implicit
 * workspace for such a folder as soon as the file is opened, and looks no higher than the
 * project). For a file outside the project, up to the root of the disk. Both spellings of a
 * folder are listed when a link makes them differ.
 */
export async function foldersOfFile(projectRoot: string, file: string): Promise<string[]> {
  const folders = new Set<string>()
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)
  const isInside = (folder: string, top: string): boolean => {
    const relation = relative(top, folder)
    return relation === '' || (!relation.startsWith('..') && !isAbsolute(relation))
  }
  for (const [root, start] of [
    [projectRoot, dirname(file)],
    [await real(projectRoot), await real(dirname(file))],
  ] as const) {
    const top = isInside(start, root) ? root : parse(start).root
    for (let folder = start; ; folder = dirname(folder)) {
      folders.add(folder)
      if (folder === top || dirname(folder) === folder) break
    }
  }
  return [...folders]
}

const exists = (file: string): boolean => {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/** Whether `.git/info/exclude` is named like that and neither it nor `info` is a link. */
async function isPlainPlace(excludeFile: string): Promise<boolean> {
  const info = dirname(excludeFile)
  if (basename(excludeFile) !== 'exclude' || basename(info) !== 'info') return false
  for (const entry of [info, excludeFile]) {
    try {
      if ((await lstat(entry)).isSymbolicLink()) return false
    } catch (error) {
      // Not there yet: it is made below.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
    }
  }
  return true
}

/**
 * Keeps `buildServer.json` out of git without touching a file of the project: its line goes into
 * `.git/info/exclude`, which is only on this machine and never committed (a worktree shares the
 * one of its repository). The file has absolute paths of this machine and one scheme in it.
 * Resolves with whether a line was added: not for a folder outside of a repository, one that git
 * ignores already, or one with the line.
 */
export async function excludeFromGit(folder: string, userEnv: Env, run: RunTool): Promise<boolean> {
  const git = '/usr/bin/git'
  // The repository is the project's, so what its configuration names must not run (IDE-130):
  // `core.fsmonitor` is a program. And an inherited GIT_DIR must not point git elsewhere.
  const env = gitEnvironment(userEnv)
  const quietly = ['-c', 'core.fsmonitor=false']
  const options = { cwd: folder }
  let prefix: string
  let excludeFile: string
  try {
    const lines = (
      await run(git, [...quietly, 'rev-parse', '--show-prefix', '--git-path', 'info/exclude'], env, options)
    ).split('\n')
    prefix = lines[0] ?? ''
    excludeFile = resolve(folder, lines[1] ?? '')
    if (lines[1] === undefined || lines[1] === '') return false
  } catch {
    return false
  }
  try {
    await run(git, [...quietly, 'check-ignore', '--quiet', '--', buildServerFile], env, options)
    return false
  } catch {
    // Exit 1: not ignored yet.
  }
  // A link in the repository would let this write into whatever it points to.
  if (!(await isPlainPlace(excludeFile))) return false
  const line = `/${prefix}${buildServerFile}`
  const before = await readFile(excludeFile, 'utf8').catch(() => '')
  if (before.split('\n').includes(line)) return false
  await mkdir(dirname(excludeFile), { recursive: true })
  await writeFile(excludeFile, `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${line}\n`)
  return true
}

/** The schemes of `xcodebuild -list -json`: the shared ones and those that Xcode makes on its own. */
async function listSchemes(project: XcodeProject, env: Env, run: RunTool): Promise<string[]> {
  let output: string
  try {
    output = await run('/usr/bin/xcodebuild', ['-list', '-json', '-project', project.project], env, {
      cwd: project.folder,
      timeoutMs: toolTimeoutMs,
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new LanguageSetupError(
      `xcodebuild -list failed in ${project.folder}: ${reason}`,
      message('language.xcode.schemesUnreadable'),
    )
  }
  try {
    // Package resolution may print before the JSON.
    const json = output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)
    const { project: listed } = JSON.parse(json) as { project?: { schemes?: unknown } }
    const schemes = Array.isArray(listed?.schemes) ? listed.schemes : []
    return schemes.filter((scheme): scheme is string => typeof scheme === 'string')
  } catch {
    throw new LanguageSetupError(
      `xcodebuild -list printed no JSON in ${project.folder}`,
      message('language.xcode.schemesUnreadable'),
    )
  }
}

/** What the server needs to know from the build state: whether there is one, and what to watch. */
function buildWatch(buildRoot: string, initial: string | null): Prepared {
  return {
    notice: initial === null ? noBuildNotice : null,
    watch: {
      initial,
      read: () => buildState(buildRoot),
      noticeFor: (state) => (state === null ? noBuildNotice : null),
    },
  }
}

/**
 * Makes an Xcode project ready for sourcekit-lsp. A `buildServer.json` in the folder of the
 * project is used as it is (it may be the user's own, or from an earlier run). Without one,
 * xcode-build-server is looked for in the PATH of the user and asked to write it, for the scheme
 * of `pickScheme`; the app never installs anything. Throws `LanguageSetupError` if that is not
 * possible, with a sentence for the status bar. The result says whether there is a build yet
 * (without one every `import` of the project is `No such module`) and how to notice one.
 */
export async function prepareXcodeProject(project: XcodeProject, env: Env, run: RunTool): Promise<Prepared> {
  const file = join(project.folder, buildServerFile)
  if (!exists(file)) {
    const tool = findOnPath(buildServerTool, env)
    if (tool === null) {
      throw new LanguageSetupError(`${buildServerTool} is not in the PATH`, missingToolNotice)
    }
    const projectName = project.project.replace(/\.xcodeproj$/, '')
    const scheme = pickScheme(await listSchemes(project, env, run), projectName)
    if (scheme === null) {
      throw new LanguageSetupError(
        `${project.project} has no scheme`,
        message('language.xcode.noScheme'),
      )
    }
    try {
      // `tool` is absolute: the file it writes into buildServer.json to start itself again.
      await run(tool, ['config', '-project', project.project, '-scheme', scheme], env, {
        cwd: project.folder,
        timeoutMs: toolTimeoutMs,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new LanguageSetupError(
        `${buildServerTool} config failed in ${project.folder}: ${reason}`,
        message('language.xcode.configFailed'),
      )
    }
    if (!exists(file)) {
      throw new LanguageSetupError(
        `${buildServerTool} config wrote no ${buildServerFile} in ${project.folder}`,
        message('language.xcode.configFailed'),
      )
    }
    await excludeFromGit(project.folder, env, run).catch(() => false)
  }
  const buildRoot = buildRootOf(readFileSync(file, 'utf8'))
  return buildRoot === null ? { notice: null } : buildWatch(buildRoot, await buildState(buildRoot))
}
