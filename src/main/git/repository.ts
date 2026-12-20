/** Finding the repository of a project, and looking into it. */
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { message, type LocalizedText } from '../../shared/i18n'
import { childPath, nativePath, relativePath } from '../../shared/paths'
import type { Env } from '../environment/shell-env'
import { identify, isSameFile } from '../projects/paths'
import { readEnvironment, withConfig } from './environment'
import { createObjectReader, type ObjectReader } from './object-reader'
import { errorDetail, runGitCommand, type GitCommand, type GitRunResult } from './run'

/** The repository that the folder of a project is in. All paths are absolute and real. */
export interface Repository {
  projectId: string
  /** `Project.root`: how the UI spells the project's folder. */
  uiRoot: string
  /** The project's folder. */
  projectRoot: string
  /** The top of the working tree. */
  top: string
  /** The project's folder below the top: empty, or ending in "/". */
  prefix: string
  /** Of this working tree: HEAD, index. For a linked worktree, below `commonDir`. */
  gitDir: string
  /** What all working trees of the repository share: branches, config. */
  commonDir: string
  /** The environment for git that only looks. */
  readEnv: Readonly<Env>
  /**
   * The files that the config includes, there or not, and HEAD if an include hangs on the
   * branch. Null if one of them cannot be told: then nobody can see whether the config changed.
   */
  includes: string[] | null
  /** Aborted when the project closes and when the app quits. */
  signal: AbortSignal
  /** Objects through one `git cat-file --batch` that lives as long as this repository (IDE-180). */
  objects: ObjectReader
  /** What was worked out for this repository and stays true as long as it is the same one. */
  memo: Map<string, Promise<unknown>>
}

/**
 * Works `load` out once per repository and key; the answer is thrown away with the repository
 * when its config or its place changes. A failed load is not kept. Not more than a few keys:
 * the oldest goes first.
 */
export function remembered<T>(repository: Repository, key: string, load: () => Promise<T>): Promise<T> {
  const known = repository.memo.get(key)
  if (known) return known as Promise<T>
  const loading = load()
  repository.memo.set(key, loading)
  loading.catch(() => repository.memo.delete(key))
  if (repository.memo.size > maxMemo) {
    const [oldest] = repository.memo.keys()
    if (oldest !== undefined) repository.memo.delete(oldest)
  }
  return loading
}

const maxMemo = 16

export type RepositoryLookup =
  | { kind: 'repository'; repository: Repository }
  | { kind: 'no-repository' }
  | { kind: 'git-missing' }
  | { kind: 'error'; detail: LocalizedText }

export interface LookupRequest {
  projectId: string
  uiRoot: string
  projectRoot: string
  env: Readonly<Env>
  signal: AbortSignal
}

const defaultTimeoutMs = 20_000
const defaultMaxOutputBytes = 64 * 1024 * 1024

/** The repository's config can name a program that every look would run. */
const noFsmonitor = ['-c', 'core.fsmonitor=false']

/** The filters that `git lfs install` sets up. They only run git-lfs. */
const lfsCommands = new Set([
  'git-lfs clean -- %f',
  'git-lfs smudge -- %f',
  'git-lfs smudge --skip -- %f',
  'git-lfs filter-process',
  'git-lfs filter-process --skip',
])

/** A setting, with the kind of config it is from and the place, for example "file:.git/config". */
export interface ConfigEntry {
  scope: string
  origin: string
  key: string
  value: string
}

/** Takes the output of `git config --show-scope --show-origin -z --get-regexp`. */
export function parseConfig(output: string): ConfigEntry[] {
  const parts = output.split('\0')
  const entries: ConfigEntry[] = []
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const [scope = '', origin = '', setting = ''] = parts.slice(index, index + 3)
    const [key = '', ...rest] = setting.split('\n')
    entries.push({ scope, origin, key, value: rest.join('\n') })
  }
  return entries
}

/**
 * `status` runs the filters of `.gitattributes` on files that were touched. Those that the user
 * has set up for all repositories stay. Those that only the repository's own config names are
 * switched off for looking, so that opening a folder cannot run a program of its choice.
 */
export function filterOverrides(entries: readonly ConfigEntry[]): [string, string][] {
  const settings = entries.map(({ scope, key, value }) => ({
    own: scope === 'local' || scope === 'worktree',
    key,
    value,
  }))
  const isTheUsers = (key: string, value: string): boolean =>
    settings.some((each) => !each.own && each.key === key && each.value === value)

  const names = new Set<string>()
  for (const { own, key, value } of settings) {
    const name = /^filter\.(.*)\.(?:clean|smudge|process)$/s.exec(key)?.[1]
    if (!own || name === undefined || value === '') continue
    if (!lfsCommands.has(value) && !isTheUsers(key, value)) names.add(name)
  }
  return [...names].flatMap((name): [string, string][] => [
    [`filter.${name}.clean`, ''],
    [`filter.${name}.smudge`, ''],
    [`filter.${name}.process`, ''],
    // A required filter that is switched off would make git fail.
    [`filter.${name}.required`, 'false'],
  ])
}

/** Where git looks for the user's own files. */
export const homeOf = (env: Readonly<Env>): string => env.HOME ?? env.USERPROFILE ?? homedir()

/**
 * The files behind `include.path` and `includeIf.<condition>.path`, for `Repository.includes`.
 * Those of a condition that does not hold count as well: it may hold later. An included file
 * that includes another is no case of its own, git has followed it.
 */
function includedFiles(
  entries: readonly ConfigEntry[],
  { top, gitDir, home }: { top: string; gitDir: string; home: string },
): string[] | null {
  const files = new Set<string>()
  for (const { origin, key, value: path } of entries) {
    if (!/^include(if\..*)?\.path$/s.test(key)) continue
    if (key.startsWith('includeif.onbranch:')) files.add(join(gitDir, 'HEAD'))
    if (path.startsWith('~/')) files.add(join(home, path.slice(2)))
    // "~name/" and "%(prefix)/" are places that only git knows.
    else if (path.startsWith('~') || path.startsWith('%(')) return null
    else if (isAbsolute(path)) files.add(path)
    // Relative to the file that names it, which git gives relative to the top.
    else if (origin.startsWith('file:')) {
      files.add(resolve(top, dirname(origin.slice('file:'.length)), path))
    } else return null
  }
  return [...files]
}

function failureOf(result: GitRunResult): RepositoryLookup {
  if (result.failure === 'not-found') return { kind: 'git-missing' }
  return { kind: 'error', detail: errorDetail(result) }
}

export async function findRepository({
  projectId,
  uiRoot,
  projectRoot,
  env,
  signal,
}: LookupRequest): Promise<RepositoryLookup> {
  const readEnv = readEnvironment(env)
  const ask = (args: string[], extra: Env = {}): Promise<GitRunResult> =>
    runGitCommand({
      args: [...noFsmonitor, '-C', projectRoot, ...args],
      env: { ...readEnv, ...extra },
      timeoutMs: defaultTimeoutMs,
      maxOutputBytes: 1024 * 1024,
      signal,
    })

  const found = await ask(
    [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-dir',
      '--git-common-dir',
      '--show-prefix',
    ],
    // In English, so that "there is none" can be told from other failures.
    { LC_ALL: 'C' },
  )
  if (found.code !== 0) {
    const none = /not a git repository \(or any|must be run in a work tree/.test(found.stderr)
    return none ? { kind: 'no-repository' } : failureOf(found)
  }
  const lines = found.stdout.split('\n')
  const [printedTop = '', printedGitDir = '', printedCommonDir = '', prefix = ''] = lines
  // git writes C:/x on Windows, too: folders are spelled the way the system does (IDE-117).
  const [top, gitDir, commonDir] = [
    nativePath(printedTop),
    nativePath(printedGitDir),
    nativePath(printedCommonDir),
  ]
  const mismatch: RepositoryLookup = {
    kind: 'error',
    detail: message('git.main.folderMismatch'),
  }
  // Four lines. More would mean a line break in a path.
  if (lines.length !== 5) return mismatch
  // Paths are given to git relative to the top, and checked against the project's folder. Both
  // have to mean the same files, whatever "core.worktree" says.
  const identity = (path: string) => identify(path).catch(() => null)
  const [here, there] = await Promise.all([identity(projectRoot), identity(join(top, prefix))])
  if (here === null || there === null || !isSameFile(here, there)) return mismatch

  const config = await ask([
    'config',
    '--show-scope',
    '--show-origin',
    '-z',
    '--get-regexp',
    '^(filter|include|includeif)\\.',
  ])
  // 1 means that there is none.
  if (config.code !== 0 && config.code !== 1) return failureOf(config)
  const entries = parseConfig(config.stdout)

  const finalEnv = withConfig(readEnv, filterOverrides(entries))
  return {
    kind: 'repository',
    repository: {
      projectId,
      uiRoot,
      projectRoot,
      top,
      prefix,
      gitDir,
      commonDir,
      readEnv: finalEnv,
      includes: includedFiles(entries, { top, gitDir, home: homeOf(env) }),
      signal,
      // Nothing starts before the first object is asked for.
      objects: createObjectReader({
        args: ['--no-optional-locks', ...noFsmonitor, '-C', top],
        env: finalEnv,
        signal,
      }),
      memo: new Map(),
    },
  }
}

export interface ReadOptions {
  timeoutMs?: number
  maxOutputBytes?: number
  input?: string
  encoding?: GitCommand['encoding']
  signal?: AbortSignal
  /** Settings on top of every config file, see `withConfig`. */
  config?: readonly [string, string][]
}

/**
 * Runs git that only looks, in the top folder of the working tree. It writes nothing, and runs
 * no program that only the repository's config names, as far as `status` goes. Other commands
 * need their own care: pass `--no-ext-diff --no-textconv` to diffs, `--no-show-signature` to
 * logs. Paths in `args` need `--literal-pathspecs`, and `--` before them. Ends when the
 * project closes.
 */
export function readGit(
  repository: Repository,
  args: string[],
  options: ReadOptions = {},
): Promise<GitRunResult> {
  const {
    timeoutMs = defaultTimeoutMs,
    maxOutputBytes = defaultMaxOutputBytes,
    input,
    encoding,
    signal,
    config,
  } = options
  return runGitCommand({
    args: ['--no-optional-locks', ...noFsmonitor, '-C', repository.top, ...args],
    env: config ? withConfig(repository.readEnv, config) : repository.readEnv,
    input,
    encoding,
    timeoutMs,
    maxOutputBytes,
    signal: signal ? AbortSignal.any([repository.signal, signal]) : repository.signal,
  })
}

/** The path of `uiPath` as git knows it, or null if it is not below the project's folder. */
export function repositoryPath(repository: Repository, uiPath: string): string | null {
  const below = relativePath(repository.uiRoot, uiPath)
  return below === null ? null : repository.prefix + below
}

/** The UI's spelling of a path as git knows it, or null if it is outside of the project. */
export function projectPath(repository: Repository, path: string): string | null {
  if (!path.startsWith(repository.prefix) || path.length === repository.prefix.length) return null
  return childPath(repository.uiRoot, path.slice(repository.prefix.length))
}
