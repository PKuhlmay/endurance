/**
 * Switching and creating branches. git does the switching and decides whether it is safe: it
 * refuses when a change would be overwritten, and then nothing has changed. Nothing here
 * forces, discards or stashes. The repository's hooks run, as they do in a terminal.
 */
import { gitBranchesChannels } from '../../shared/git-branches'
import { nativePath } from '../../shared/paths'
import type {
  BranchChangeResult,
  BranchListing,
  LocalBranch,
  RemoteBranch,
} from '../../shared/git-branches'
import type { GitContext, RegisterGitPart } from './context'
import type { GitOperation } from './operations'
import { readGit, type Repository, type RepositoryLookup } from './repository'
import { errorDetail } from './run'
import { parseStatus } from './status-parse'

const isString = (value: unknown): value is string => typeof value === 'string'

const localPrefix = 'refs/heads/'
const remotePrefix = 'refs/remotes/'

const noRepository = (found: Exclude<RepositoryLookup, { kind: 'repository' }>): string => {
  switch (found.kind) {
    case 'no-repository':
      return 'Hier gibt es kein Git-Repository.'
    case 'git-missing':
      return 'git wurde nicht gefunden.'
    case 'error':
      return found.detail
  }
}

// --- Names ----------------------------------------------------------------------------------

const hasControlCharacter = (text: string): boolean =>
  [...text].some((char) => char < ' ' || char === '\x7f')

/**
 * Why `name` cannot be the name of a new branch, in German, or null. A name never begins with
 * "-", so that no name can become an option of git; git itself says what else is wrong with it.
 */
export async function branchNameProblem(
  repository: Repository,
  name: string,
): Promise<string | null> {
  if (name === '') return 'Bitte gib einen Namen ein.'
  if (name.startsWith('-')) return 'Zweignamen dürfen nicht mit „-“ beginnen.'
  if (hasControlCharacter(name)) return 'Der Name enthält Zeichen, die nicht erlaubt sind.'
  // "@" means HEAD to git, and "refs/…" would make a branch that is easily taken for a ref.
  if (name === '@' || name.startsWith('refs/')) return 'Dieser Name ist nicht möglich.'
  const checked = await readGit(repository, ['check-ref-format', '--branch', name])
  if (checked.failure !== null) return 'git konnte den Namen nicht prüfen.'
  // `--branch` also expands "@{-1}" to the name of the branch before: that is no name.
  if (checked.code !== 0 || checked.stdout !== `${name}\n`) {
    return 'Das ist kein gültiger Zweigname. Nicht erlaubt sind unter anderem Leerzeichen, „..“, „~“, „^“, „:“, „?“, „*“, „[“, „\\“ und ein Punkt oder „.lock“ am Ende.'
  }
  return null
}

// --- The list -------------------------------------------------------------------------------

const byName = <Item extends { name: string }>(a: Item, b: Item): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0

const byRemote = (a: RemoteBranch, b: RemoteBranch): number =>
  a.remote < b.remote ? -1 : a.remote > b.remote ? 1 : byName(a, b)

/** The branch that HEAD names, or null while it is detached. */
async function currentBranch(repository: Repository): Promise<string | null | undefined> {
  const head = await readGit(repository, ['symbolic-ref', '--quiet', 'HEAD'])
  // With --quiet, 1 means that HEAD is not a symbolic ref.
  if (head.code === 1) return null
  if (head.code !== 0) return undefined
  const ref = head.stdout.trim()
  return ref.startsWith(localPrefix) ? ref.slice(localPrefix.length) : null
}

async function readListing(repository: Repository): Promise<BranchListing> {
  const [refs, remotes, current] = await Promise.all([
    readGit(repository, [
      'for-each-ref',
      // Every field ends with NUL, so that no name or path can be taken for a border.
      '--format=%(refname)%00%(worktreepath)%00%(symref)%00',
      localPrefix,
      remotePrefix,
    ]),
    readGit(repository, ['remote']),
    currentBranch(repository),
  ])
  for (const result of [refs, remotes]) {
    if (result.code !== 0) return { ok: false, detail: errorDetail(result) }
  }
  if (current === undefined) return { ok: false, detail: 'HEAD konnte nicht gelesen werden.' }

  // A remote's name may contain "/", so the longest one that fits is the remote.
  const remoteNames = remotes.stdout
    .split('\n')
    .filter((name) => name !== '')
    .sort((a, b) => b.length - a.length)
  const fields = refs.stdout.split('\0')
  const local: LocalBranch[] = []
  const remoteBranches: RemoteBranch[] = []
  for (let index = 0; index + 2 < fields.length; index += 3) {
    // The line break that ends a record comes in front of the next one.
    const ref = (fields[index] ?? '').replace(/^\n/, '')
    const worktree = fields[index + 1] ?? ''
    const symref = fields[index + 2] ?? ''
    if (ref.startsWith(localPrefix)) {
      const name = ref.slice(localPrefix.length)
      const isCurrent = name === current
      local.push({
        name,
        current: isCurrent,
        // git prints the folder with "/" on Windows.
        elsewhere: worktree !== '' && !isCurrent ? nativePath(worktree) : null,
      })
    } else if (ref.startsWith(remotePrefix) && symref === '') {
      const rest = ref.slice(remotePrefix.length)
      const remote = remoteNames.find((each) => rest.startsWith(`${each}/`))
      const name = remote === undefined ? '' : rest.slice(remote.length + 1)
      if (remote !== undefined && name !== '') remoteBranches.push({ remote, name })
    }
  }
  const taken = new Set(local.map((branch) => branch.name))
  return {
    ok: true,
    current,
    local: local.sort(byName),
    remote: remoteBranches.filter((branch) => !taken.has(branch.name)).sort(byRemote),
  }
}

// --- Changing -------------------------------------------------------------------------------

/** What `git switch` gets in every case. */
const switching = [
  'switch',
  // Without this, git replaces an ignored file that the other branch has, and it is gone.
  '--no-overwrite-ignore',
] as const

const gitFailed = (detail: string): BranchChangeResult => ({
  ok: false,
  reason: 'git',
  detail,
  switched: false,
})

const headRef = async (repository: Repository): Promise<string | null> => {
  const head = await readGit(repository, ['symbolic-ref', '--quiet', 'HEAD'])
  return head.code === 0 ? head.stdout.trim() : null
}

/**
 * Runs the switch. If git fails, HEAD may have moved nevertheless: a hook that runs after the
 * switch can make git end with an error.
 */
async function perform(
  { repository, git }: GitOperation,
  args: string[],
  branch: string,
): Promise<BranchChangeResult> {
  const target = `${localPrefix}${branch}`
  const before = await headRef(repository)
  const result = await git(args)
  if (result.code === 0) return { ok: true }
  if (result.failure === 'cancelled') return { ok: false, reason: 'unavailable' }
  const after = await headRef(repository)
  return {
    ok: false,
    reason: 'git',
    detail: errorDetail(result),
    switched: after === target && before !== target,
  }
}

/** Written by the editor next to a file it saves, for a moment. */
const isTemporary = (path: string): boolean =>
  path.slice(path.lastIndexOf('/') + 1).startsWith('.endurance-save-')

/**
 * How many files of the whole working tree at `repository.top` are changed or new, or null if
 * git cannot say. Not counted: another repository below the folder, and what the editor writes
 * for a moment.
 */
export async function uncommittedFiles(repository: Repository): Promise<number | null> {
  const result = await readGit(repository, [
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=all',
    '--ignore-submodules=dirty',
  ])
  if (result.code !== 0) return null
  return parseStatus(result.stdout).records.filter(
    ({ type, path }) => type !== 'untracked' || (!path.endsWith('/') && !isTemporary(path)),
  ).length
}

export const registerGitBranches: RegisterGitPart = ({ ipc, status, operations }: GitContext) => {
  /** Runs a change of the repository, under the same lock as everything that changes it. */
  async function change(
    projectId: string,
    task: (operation: GitOperation) => Promise<BranchChangeResult>,
  ): Promise<BranchChangeResult> {
    const outcome = await operations.run(projectId, task)
    return outcome.status === 'done' ? outcome.value : { ok: false, reason: 'unavailable' }
  }

  ipc.handle(gitBranchesChannels.list, [isString], async (projectId) => {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return { ok: false, detail: noRepository(found) }
    return readListing(found.repository)
  })

  ipc.handle(gitBranchesChannels.uncommitted, [isString], async (projectId) => {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return 0
    // The whole working tree, not only the project's folder: that is what a switch changes.
    return (await uncommittedFiles(found.repository)) ?? 0
  })

  ipc.handle(gitBranchesChannels.switch, [isString, isString], (projectId, name) =>
    change(projectId, async (operation) => {
      const branches = await readListing(operation.repository)
      if (!branches.ok) return gitFailed(branches.detail)
      const branch = branches.local.find((each) => each.name === name)
      if (!branch) return { ok: false, reason: 'gone' }
      if (branch.elsewhere !== null) {
        return { ok: false, reason: 'elsewhere', folder: branch.elsewhere }
      }
      // `--end-of-options`: a name is never an option, even one that begins with "-".
      return perform(operation, [...switching, '--no-guess', '--end-of-options', name], name)
    }),
  )

  ipc.handle(
    gitBranchesChannels.switchRemote,
    [isString, isString, isString],
    (projectId, remote, name) =>
      change(projectId, async (operation) => {
        const branches = await readListing(operation.repository)
        if (!branches.ok) return gitFailed(branches.detail)
        // Only what the list has: a remote branch without a local one of the same name.
        if (!branches.remote.some((each) => each.remote === remote && each.name === name)) {
          return { ok: false, reason: 'gone' }
        }
        const problem = await branchNameProblem(operation.repository, name)
        if (problem !== null) return { ok: false, reason: 'invalid', detail: problem }
        return perform(
          operation,
          [
            ...switching,
            '--track=direct',
            `--create=${name}`,
            '--end-of-options',
            `${remotePrefix}${remote}/${name}`,
          ],
          name,
        )
      }),
  )

  ipc.handle(gitBranchesChannels.create, [isString, isString], (projectId, name) =>
    change(projectId, async (operation) => {
      const problem = await branchNameProblem(operation.repository, name)
      if (problem !== null) return { ok: false, reason: 'invalid', detail: problem }
      // From the current HEAD, which is what `switch --create` starts at without a start point.
      return perform(operation, [...switching, `--create=${name}`], name)
    }),
  )
}
