/**
 * Push, pull and the quiet fetch. Push and pull are what the user asked for: they run as in a
 * terminal (hooks included, git's configuration decides), only that nothing can ask for input.
 * The quiet fetch nobody asked for, so it does not run what the repository's own configuration
 * names, see `quietFetchSetup`.
 */
import {
  gitSyncChannels,
  type FetchOutcome,
  type PullLeftovers,
  type SyncProblem,
  type SyncResult,
} from '../../shared/git-sync'
import type { LocalizedText } from '../../shared/i18n'
import type { Env } from '../environment/shell-env'
import { activityOf, plainText } from './commit'
import type { GitContext, RegisterGitPart } from './context'
import type { GitOperation, OperationOutcome } from './operations'
import { errorDetail, type GitRunResult } from './run'

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/** The messages below are matched, so git has to say them in English. */
const english: Env = { LC_ALL: 'C' }

const cancelled: SyncResult = { ok: false, reason: 'cancelled' }

// --- What went wrong ------------------------------------------------------------------------

/**
 * What git's failure was, from its message in English. Pull and push are told apart by what
 * they can say. Order matters: a message about a host that cannot be reached ends with a
 * remark about access rights, and an HTTP error is "unable to access" first.
 */
export function classify(said: string): SyncProblem {
  const is = (pattern: RegExp): boolean => pattern.test(said)
  // The first two are a rebase's, the third the words of a fast-forward or a merge.
  if (
    is(
      /Applying autostash resulted in conflicts|Your changes are safe in the stash|Your local changes are stashed, however applying them\s+resulted in conflicts/,
    )
  ) {
    return 'stash-conflict'
  }
  if (
    is(
      /CONFLICT \(|Merge conflict in|could not apply [0-9a-f]+|Automatic merge failed|unmerged files|unresolved conflict|You have unmerged paths|Resolve all conflicts/i,
    )
  ) {
    return 'conflict'
  }
  if (
    is(
      /no upstream branch|no tracking information|No configured push destination|did not specify\s+a branch/i,
    )
  ) {
    return 'no-upstream'
  }
  if (is(/\[remote rejected\]/)) return 'refused'
  if (is(/non-fast-forward|\(fetch first\)|tip of your current branch is behind/)) {
    return 'rejected'
  }
  if (
    is(
      /Authentication failed|could not read (?:Username|Password)|terminal prompts disabled|Permission denied \(|The requested URL returned error: (?:401|403)|Host key verification failed|HTTP Basic: Access denied|Invalid username or password/i,
    )
  ) {
    return 'authentication'
  }
  if (
    is(
      /Could not resolve host|unable to access|Failed to connect|Couldn't connect|Connection (?:refused|timed out|reset|closed)|Network is unreachable|No route to host|Operation timed out|Temporary failure in name resolution|early EOF|remote end hung up|ssh: connect to host|SSL|TLS/i,
    )
  ) {
    return 'network'
  }
  return 'other'
}

// --- Push and pull --------------------------------------------------------------------------

type Head = { kind: 'branch'; name: string } | { kind: 'detached' } | { kind: 'failed'; result: GitRunResult }

async function headOf(git: GitOperation['git']): Promise<Head> {
  const head = await git(['symbolic-ref', '--quiet', 'HEAD'])
  // With --quiet, 1 means that HEAD is not a symbolic ref.
  if (head.failure === null && head.code === 1) return { kind: 'detached' }
  if (head.failure !== null || head.code !== 0) return { kind: 'failed', result: head }
  return { kind: 'branch', name: head.stdout.trim().replace(/^refs\/heads\//, '') }
}

/** The commit HEAD is at, or null if there is none. */
async function commitOf(git: GitOperation['git']): Promise<string | null> {
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD'])
  return head.failure === null && head.code === 0 ? head.stdout.trim() : null
}

/** A run that did not work, as the result the UI gets. */
function failureOf(result: GitRunResult): SyncResult {
  if (result.failure === 'cancelled') return cancelled
  if (result.failure === 'not-found') return { ok: false, reason: 'unavailable' }
  return {
    ok: false,
    reason: 'git',
    problem: result.failure === 'timeout' ? 'network' : 'other',
    detail: errorDetail(result),
    activity: null,
  }
}

/**
 * The remote a new branch is created on: what `branch.<name>.pushRemote` says, else
 * `remote.pushDefault`, else the only remote there is, else `origin`. Null if there is no remote.
 */
export function pushRemoteOf(
  configured: { branch: string | null; pushDefault: string | null },
  remotes: readonly string[],
): string | null {
  const named = configured.branch ?? configured.pushDefault
  if (named !== null) return named
  if (remotes.length === 0) return null
  return remotes.length === 1 ? (remotes[0] ?? null) : 'origin'
}

/** A setting of the repository, or null where it is not set (git says so with code 1). */
async function settingOf(git: GitOperation['git'], key: string): Promise<string | null> {
  const result = await git(['config', '--get', key])
  const value = result.failure === null && result.code === 0 ? result.stdout.trim() : ''
  return value === '' ? null : value
}

/** The remote for a push that creates the branch, or the run that went wrong finding it. */
async function remoteForNewBranch(
  git: GitOperation['git'],
  branch: string,
): Promise<{ remote: string | null } | { failed: GitRunResult }> {
  const remotes = await git(['remote'])
  if (remotes.failure !== null || remotes.code !== 0) return { failed: remotes }
  const names = remotes.stdout.split('\n').filter((name) => name !== '')
  const remote = pushRemoteOf(
    {
      branch: await settingOf(git, `branch.${branch}.pushRemote`),
      pushDefault: await settingOf(git, 'remote.pushDefault'),
    },
    names,
  )
  // The name comes from the repository's configuration: only one that `git remote` lists is
  // handed on, so that it can never be read as an option (or as a URL).
  return { remote: remote !== null && names.includes(remote) ? remote : null }
}

/** The commit that the stash is at, or null if there is none. */
async function stashOf(git: GitOperation['git']): Promise<string | null> {
  const stash = await git(['rev-parse', '--verify', '--quiet', 'refs/stash'])
  return stash.failure === null && stash.code === 0 ? stash.stdout.trim() : null
}

/** What a pull knew before it began, to tell what it left behind. */
interface PullStart {
  stash: string | null
}

/** How long taking a stopped pull back may take: a hook may run again, but nobody waits for ever. */
const tidyTimeoutMs = 60_000

/**
 * What a pull that the user stopped has left (IDE-193). `git pull --rebase --autostash` parks the
 * changes in a stash, and a rebase or merge that is not finished is still going on: git was only
 * told to end. Both are taken back if git lets them be (`rebase --abort` and `merge --abort`
 * put the parked changes back); what is left is returned, to be told to the user. Null if the
 * pull had not touched anything, as when it was still fetching.
 */
async function tidyAfterPull(
  { repository, git }: GitOperation,
  start: PullStart,
): Promise<PullLeftovers | null> {
  const activity = await activityOf(repository.gitDir)
  let undone = false
  let detail: LocalizedText | null = null
  if (activity === 'rebase' || activity === 'merge') {
    const result = await git([activity, '--abort'], { env: english, timeoutMs: tidyTimeoutMs })
    undone = result.failure === null && result.code === 0 && (await activityOf(repository.gitDir)) === null
    if (!undone) detail = errorDetail(result)
  }
  const stashed = (await stashOf(git)) !== start.stash
  if (activity === null && !stashed) return null
  return { activity, undone, stashed, detail }
}

async function syncTask(
  kind: 'push' | 'pull',
  branch: string,
  createOnServer: boolean,
  { repository, signal, git }: GitOperation,
  start: PullStart,
): Promise<SyncResult> {
  const head = await headOf(git)
  if (signal.aborted) return cancelled
  if (head.kind === 'failed') return failureOf(head.result)
  const activity = await activityOf(repository.gitDir)
  // A rebase has HEAD detached, and says more about what to do than "no branch".
  if (head.kind === 'detached') {
    return activity === null
      ? { ok: false, reason: 'detached' }
      : { ok: false, reason: 'in-progress', activity }
  }
  if (head.name !== branch) return { ok: false, reason: 'head-moved' }
  // A pull in the middle of a merge only adds to the confusion; a push is no harm.
  if (kind === 'pull' && activity !== null) return { ok: false, reason: 'in-progress', activity }

  let pushArgs = ['push']
  if (kind === 'push' && createOnServer) {
    const found = await remoteForNewBranch(git, branch)
    if (signal.aborted) return cancelled
    if ('failed' in found) return failureOf(found.failed)
    if (found.remote === null) {
      return { ok: false, reason: 'git', problem: 'no-remote', detail: null, activity: null }
    }
    pushArgs = ['push', '--set-upstream', '--end-of-options', found.remote, branch]
  }

  const before = await commitOf(git)
  if (kind === 'pull') start.stash = await stashOf(git)
  // Pull follows the user's configuration (rebase or merge); the changes that are not committed
  // are parked while it runs, and put back after it.
  const result = await git(kind === 'push' ? pushArgs : ['pull', '--autostash'], { env: english })
  if (result.failure !== null) return failureOf(result)
  const detail = plainText(result.stdout, result.stderr)
  // A pull that is done can still say that the parked changes did not fit: also with code 0.
  if (result.code === 0 && classify(detail ?? '') !== 'stash-conflict') {
    const changed =
      kind === 'push' ? !/Everything up-to-date/.test(detail ?? '') : before !== (await commitOf(git))
    return { ok: true, changed, detail }
  }
  const problem = classify(detail ?? '')
  return {
    ok: false,
    reason: 'git',
    problem,
    detail,
    activity: problem === 'conflict' ? await activityOf(repository.gitDir) : null,
  }
}

/** The push or pull that runs for a project: what the user's "Abbrechen" ends. */
const running = new Map<string, AbortController>()

async function sync(
  git: GitContext,
  kind: 'push' | 'pull',
  projectId: string,
  branch: string,
  createOnServer: boolean,
): Promise<SyncResult> {
  // Rejects if the project is not open.
  await git.status.lookup(projectId)
  const own = new AbortController()
  running.set(projectId, own)
  const start: PullStart = { stash: null }
  let outcome: OperationOutcome<SyncResult>
  try {
    outcome = await git.operations.run(
      projectId,
      async (operation) => {
        try {
          return await syncTask(kind, branch, createOnServer, operation, start)
        } catch (error) {
          if (operation.signal.aborted) return cancelled
          console.error(error)
          return {
            ok: false,
            reason: 'git',
            problem: 'other',
            detail: error instanceof Error ? error.message : null,
            activity: null,
          } satisfies SyncResult
        }
      },
      { signal: own.signal },
    )
  } finally {
    if (running.get(projectId) === own) running.delete(projectId)
  }
  switch (outcome.status) {
    case 'done':
      return outcome.value.ok === false && outcome.value.reason === 'cancelled' && own.signal.aborted
        ? withLeftovers(git, projectId, kind, start, outcome.value)
        : outcome.value
    case 'cancelled':
      return cancelled
    default:
      return { ok: false, reason: 'unavailable' }
  }
}

/**
 * A cancelled pull, with what it left behind. Only for a stop that the user asked for: a project
 * that is closed, or an app that quits, has nobody to tell, and git is not started again then.
 */
async function withLeftovers(
  git: GitContext,
  projectId: string,
  kind: 'push' | 'pull',
  start: PullStart,
  result: SyncResult,
): Promise<SyncResult> {
  if (kind !== 'pull') return result
  try {
    const outcome = await git.operations.run(projectId, (operation) => tidyAfterPull(operation, start))
    if (outcome.status === 'done' && outcome.value !== null) {
      return { ok: false, reason: 'cancelled', left: outcome.value }
    }
  } catch (error) {
    console.error(error)
  }
  return result
}

// --- The quiet fetch ------------------------------------------------------------------------

/** How long a quiet fetch may take. Nobody waits for it. */
const fetchTimeoutMs = 2 * 60_000

/** The protocols of `operationEnvironment`, without "git": it has no login, and runs a proxy. */
const fetchProtocols = 'file:http:https:ssh'

/**
 * Of the configuration, what the quiet fetch needs to know to leave out the repository's part:
 * the scope of each value tells whether the user's own (system, global, command line) or the
 * repository's (local, worktree) has set it.
 */
export const trustedSettingsPattern =
  '^(core\\.sshcommand|credential\\..*|http\\..*|url\\..*|remote\\..*\\.proxy.*)$'

/**
 * Settings that send a fetch somewhere else than where the URL says: a proxy, another host name,
 * a rewritten URL. Set by the repository, they would let a middleman answer "log in" and be
 * handed what the credential helpers of the user know about the real host.
 */
const redirectingSetting = /^(http\..*|url\..*|remote\..*\.proxy.*)$/

export interface QuietFetchSetup {
  /** `-c` options, in front of `fetch`. */
  config: string[]
  env: Env
}

/** A word for the shell that runs `GIT_SSH_COMMAND`. */
const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`

/**
 * What a fetch that nobody asked for must not run, although the repository's configuration
 * names it. The fetch never touches the index or the working tree, so filters, `fsmonitor`,
 * attributes and submodule configuration cannot run in the first place.
 *
 * - Hooks (`reference-transaction`, `pre-auto-gc`): none, `core.hooksPath` points at nothing.
 * - Automatic maintenance, which starts a `gc` that would run `pre-auto-gc`: off.
 * - `core.sshCommand` of the repository: replaced through `GIT_SSH_COMMAND`, which wins over
 *   it, by the user's own command (environment, or global configuration, or `ssh`), asked to
 *   never ask (`BatchMode`) and to give up after a while.
 * - `credential.helper` and `credential.<url>.helper` of the repository: the list is reset, and
 *   the user's own helpers (system, global) are put back, in their order.
 * - `remote.<name>.uploadpack`, which a local remote runs as a program: `--upload-pack` wins.
 * - No `git://` (see `fetchProtocols`), which is where `core.gitProxy` runs a command.
 * - No submodules: `--recurse-submodules=no` wins over `fetch.recurseSubmodules`.
 *
 * `output` is `git config --show-scope -z --get-regexp trustedSettingsPattern`.
 */
export function quietFetchSetup(output: string, userEnv: Readonly<Env>): QuietFetchSetup {
  const parts = output.split('\0')
  let sshCommand: string | undefined
  const helpers: string[] = []
  const extraHeaders = new Set<string>()
  let redirected = false
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const scope = parts[index]
    const [key = '', ...rest] = (parts[index + 1] ?? '').split('\n')
    if (scope === 'local' || scope === 'worktree') {
      if (redirectingSetting.test(key)) redirected = true
      continue
    }
    const value = rest.join('\n')
    if (key === 'core.sshcommand') sshCommand = value
    else if (/^credential\..*helper$/.test(key)) helpers.push(`${key}=${value}`)
    else if (/^http\..*extraheader$/.test(key)) extraHeaders.add(key)
  }
  // An empty variable is none: git itself takes it so, and "-o BatchMode" alone is no command.
  const base =
    userEnv.GIT_SSH_COMMAND ||
    sshCommand ||
    (userEnv.GIT_SSH ? quoted(userEnv.GIT_SSH) : 'ssh')
  // A repository that redirects the fetch gets no helper and no header of the user's: nothing
  // that proves who the user is. An empty `http.extraHeader` clears the ones set before it.
  const settings = [
    'core.hooksPath=/dev/null',
    'gc.auto=0',
    'maintenance.auto=false',
    'credential.helper=',
    ...(redirected ? ['http.extraHeader=', ...[...extraHeaders].map((key) => `${key}=`)] : helpers),
  ]
  return {
    config: settings.flatMap((setting) => ['-c', setting]),
    env: {
      GIT_SSH_COMMAND: `${base} -o BatchMode=yes -o ForwardAgent=no -o ConnectTimeout=20`,
      GIT_ALLOW_PROTOCOL: fetchProtocols,
    },
  }
}

async function fetchTask({ repository, signal, git }: GitOperation): Promise<FetchOutcome> {
  const settings = await git([
    'config',
    '--show-scope',
    '-z',
    '--get-regexp',
    trustedSettingsPattern,
  ])
  // 1 means that nothing is set.
  if (settings.failure === null && settings.code !== 0 && settings.code !== 1) return 'failed'
  if (settings.failure !== null) return signal.aborted ? 'skipped' : 'failed'
  const { config, env } = quietFetchSetup(settings.stdout, repository.readEnv)
  const result = await git(
    [
      ...config,
      'fetch',
      '--recurse-submodules=no',
      '--no-write-fetch-head',
      '--upload-pack=git-upload-pack',
    ],
    { env, timeoutMs: fetchTimeoutMs },
  )
  if (result.failure === 'cancelled') return 'skipped'
  return result.failure === null && result.code === 0 ? 'done' : 'failed'
}

async function quietFetch(git: GitContext, projectId: string): Promise<FetchOutcome> {
  // Nobody asked for this one, so it does not connect to the remotes of a folder that the user
  // does not trust (IDE-130).
  if (!git.projects.isTrusted(projectId)) return 'skipped'
  try {
    await git.status.lookup(projectId)
    const outcome = await git.operations.run(
      projectId,
      async (operation) => {
        try {
          return await fetchTask(operation)
        } catch {
          return operation.signal.aborted ? 'skipped' : 'failed'
        }
      },
      { background: true },
    )
    return outcome.status === 'done' ? outcome.value : 'skipped'
  } catch {
    // The project is not open (any more).
    return 'skipped'
  }
}

export const registerGitSync: RegisterGitPart = (git) => {
  git.ipc.handle(
    gitSyncChannels.push,
    [isString, isString, isBoolean],
    (projectId, branch, createOnServer) => sync(git, 'push', projectId, branch, createOnServer),
  )
  git.ipc.handle(gitSyncChannels.pull, [isString, isString], (projectId, branch) =>
    sync(git, 'pull', projectId, branch, false),
  )
  git.ipc.handle(gitSyncChannels.fetch, [isString], (projectId) => quietFetch(git, projectId))
  git.ipc.handle(gitSyncChannels.cancel, [isString], (projectId) => {
    running.get(projectId)?.abort()
  })
}
