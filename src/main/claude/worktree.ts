/**
 * The copies that sessions can work in: Git worktrees beside the project folder, each on a
 * branch of its own. Here is all that Git and the file system have to say about them: making
 * one, telling whether a folder is one that Endurance has made, what would be lost with it, and
 * removing it. When the user is asked is decided in `copy-removal.ts`.
 */
import { lstat, mkdir, readFile, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  copiesFolderOf,
  copyBranchOf,
  copyNameProblem,
  type CopyInfo,
} from '../../shared/claude'
import { isAtOrBelowPath, isSamePath, nativePath } from '../../shared/paths'
import type { Env } from '../environment/shell-env'
import { isCleanPath, isSameFile } from '../projects/paths'
import { runGit, type GitResult } from '../start/git'

/** A checkout of a large repository takes a while. */
const checkoutTimeoutMs = 10 * 60_000
const askTimeoutMs = 60_000
/** Status and file lists of a large repository. */
const maxOutput = 64 * 1024 * 1024

/**
 * No hook runs and no program watches the files: neither a program of the repository has a say
 * in what happens to a copy, nor can one leave a half-made copy behind.
 */
const quietly = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']

/** Nobody can answer a question here, for example one of a filter that fetches large files. */
const noQuestions: Env = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GCM_INTERACTIVE: 'never',
}

type Git = (args: string[], timeoutMs?: number) => Promise<GitResult>

const gitIn =
  (folder: string, env: Readonly<Env>): Git =>
  (args, timeoutMs = askTimeoutMs) =>
    runGit(['-C', folder, ...quietly, ...args], { ...env, ...noQuestions }, timeoutMs, maxOutput)

const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '')

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

const exists = async (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    (error: unknown) => {
      if (codeOf(error) === 'ENOENT') return false
      throw error
    },
  )

async function isSameFolder(one: string, other: string): Promise<boolean> {
  const [a, b] = await Promise.all([one, other].map((path) => stat(path, { bigint: true })))
  return a !== undefined && b !== undefined && isSameFile(a, b)
}

// --- Which folder is a copy ---------------------------------------------------------------

/** What Endurance writes into the folder in which Git keeps a worktree, once it has made one. */
const noteName = 'endurance-copy.json'

/** A folder that Endurance has made as a copy, and that still is one. */
export interface Copy {
  folder: string
  /** The folder of the repository, which was the project that it was made from. */
  repository: string
  name: string
  /** Where Git keeps what belongs to this worktree alone. */
  adminDir: string
  /** What is checked out; null while it is on no branch. */
  branch: string | null
}

export const copyInfoOf = ({ name, folder, branch }: Copy): CopyInfo => ({ name, folder, branch })

/** The text of a `.git` file points to a folder, relative to the one it is in. */
async function gitDirNamedIn(folder: string): Promise<string> {
  const file = join(folder, '.git')
  // A link could lead to the file of another folder.
  if (!(await lstat(file)).isFile()) throw new Error(`Not a file: ${file}`)
  const named = /^gitdir: (.+?)\r?\n?$/.exec(await readFile(file, 'utf8'))?.[1]
  if (named === undefined) throw new Error(`No Git folder named in ${file}`)
  return realpath(resolve(folder, named))
}

/** Where a repository keeps its data: usually `.git`, which can also point elsewhere. */
async function gitDirOf(repository: string): Promise<string> {
  const entry = join(repository, '.git')
  return (await lstat(entry)).isDirectory() ? entry : gitDirNamedIn(repository)
}

/**
 * The copy that `folder` is, or null. All of this has to hold, whatever a saved list or a
 * session says about the folder: it is its own real path; Git keeps it as a worktree of the
 * repository, and each of the two points to the other; Endurance has noted there that it made
 * this worktree, in this folder; and the folder is where copies of that repository are made. A
 * worktree that someone else puts in the same place has no such note.
 */
export async function readCopy(folder: string): Promise<Copy | null> {
  try {
    if (!isCleanPath(folder) || (await realpath(folder)) !== folder) return null
    const adminDir = await gitDirNamedIn(folder)
    const back = (await readFile(join(adminDir, 'gitdir'), 'utf8')).trimEnd()
    // Git writes these paths itself; on Windows its drive letter may differ in case (IDE-117).
    if (!isSamePath(resolve(adminDir, back), join(folder, '.git'))) return null

    const note: unknown = JSON.parse(await readFile(join(adminDir, noteName), 'utf8'))
    if (typeof note !== 'object' || note === null) return null
    const { folder: noted, repository, name } = note as Record<string, unknown>
    if (noted !== folder || typeof repository !== 'string' || typeof name !== 'string') return null
    if (!isCleanPath(repository) || copyNameProblem(name) !== null) return null
    if (folder !== join(copiesFolderOf(repository), name)) return null
    const kept = join(await realpath(await gitDirOf(repository)), 'worktrees')
    if (!isSamePath(resolve(adminDir, '..'), kept)) return null

    const head = await readFile(join(adminDir, 'HEAD'), 'utf8')
    const branch = /^ref: refs\/heads\/(.+?)\n?$/.exec(head)?.[1] ?? null
    return { folder, repository, name, adminDir, branch }
  } catch {
    // Anything that is missing or cannot be read: not a copy that is safe to treat as one.
    return null
  }
}

// --- Making one ---------------------------------------------------------------------------

export type CopyCreation =
  | {
      status: 'created'
      folder: string
      /** Takes back all that this call has made. Only for a copy that nothing has used yet. */
      discard(): Promise<void>
    }
  /** Nothing is left of the attempt. The message is for the user. */
  | { status: 'failed'; message: string }

interface Worktree {
  folder: string
  locked: boolean
}

/** The worktrees that Git has for a repository, the repository's own among them. */
async function worktreesOf(git: Git): Promise<Worktree[] | null> {
  const result = await git(['worktree', 'list', '--porcelain', '-z'])
  if (result.code !== 0) return null
  const found: Worktree[] = []
  for (const line of result.stdout.split('\0')) {
    if (line.startsWith('worktree ')) {
      found.push({ folder: nativePath(line.slice('worktree '.length)), locked: false })
    }
    const last = found.at(-1)
    if (last && (line === 'locked' || line.startsWith('locked '))) last.locked = true
  }
  return found
}

class Refusal extends Error {}

/** For `throw`: ends the attempt with a message for the user. */
function refusal(message: string, git?: GitResult): Refusal {
  const detail = git ? git.stderr.trim() || (git.failure?.message ?? '') : ''
  return new Refusal(detail === '' ? message : `${message}\n${detail}`)
}

async function outputOf(git: Git, args: string[], message: string): Promise<string> {
  const result = await git(args)
  if (result.failure?.code === 'ENOENT') throw refusal('git wurde nicht gefunden.', result)
  if (result.code !== 0) throw refusal(message, result)
  return result.stdout
}

/** Refuses every project folder that is not the main folder of a repository with a commit. */
async function startingPoint(git: Git, root: string): Promise<string> {
  const places = await outputOf(
    git,
    ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
    'Der Projektordner ist kein Git-Repository, von dem es eine Kopie geben kann.',
  )
  const [top = '', gitDir = '', commonDir = ''] = linesOf(places)
  if (!(await isSameFolder(top, root))) {
    throw refusal(
      `Der Projektordner ist nur ein Unterordner des Git-Repositorys in „${nativePath(top)}“. ` +
        'Eine eigene Kopie gibt es nur für dessen obersten Ordner: Öffne ihn als Projekt.',
    )
  }
  if (!(await isSameFolder(gitDir, commonDir))) {
    throw refusal(
      'Dieser Projektordner ist selbst schon eine Kopie (ein Git-Worktree). Lege neue Kopien ' +
        `vom Hauptordner des Repositorys aus an: ${resolve(commonDir, '..')}`,
    )
  }
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (head.code !== 0) {
    throw refusal(
      'Das Repository hat noch keinen Commit. Eine Kopie beginnt beim letzten Commit: ' +
        'Lege zuerst einen an.',
    )
  }
  return head.stdout.trim()
}

/** Refuses a name whose branch or folder is taken, and leaves what has it as it is. */
async function assertFree(git: Git, target: string, branch: string): Promise<void> {
  const failed = 'Die Kopie konnte nicht angelegt werden.'
  const refs = linesOf(await outputOf(git, ['for-each-ref', '--format=%(refname)', 'refs/heads'], failed))
  // Without regard to case, as the file system of a Mac has it. A branch also stands in the
  // way of one below it, and the other way round.
  const wanted = `refs/heads/${branch}`.toLowerCase()
  const clash = refs.find((ref) => {
    const other = ref.toLowerCase()
    return other === wanted || wanted.startsWith(`${other}/`) || other.startsWith(`${wanted}/`)
  })
  if (clash !== undefined) {
    throw refusal(
      `Den Zweig „${clash.slice('refs/heads/'.length)}“ gibt es schon. Bitte wähle einen anderen Namen.`,
    )
  }
  const known = await worktreesOf(git)
  if (known === null) throw refusal(failed)
  if (known.some((each) => each.folder.toLowerCase() === target.toLowerCase())) {
    throw refusal(
      `Git führt unter „${target}“ schon eine Kopie (siehe „git worktree list“). ` +
        'Bitte wähle einen anderen Namen.',
    )
  }
}

/** Makes one folder. False if something is there already. */
async function makeFolder(folder: string, parent: string): Promise<boolean> {
  try {
    await mkdir(folder)
    return true
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false
    const noRight = ['EACCES', 'EPERM', 'EROFS'].includes(codeOf(error) ?? '')
    throw refusal(
      noRight
        ? `In „${parent}“ kann Endurance keinen Ordner anlegen: Dort fehlen die Schreibrechte.`
        : `Der Ordner „${folder}“ konnte nicht angelegt werden: ${String(error)}`,
    )
  }
}

/**
 * Makes the copy `name` of the repository in `root`, from its last commit. Every step claims
 * what it makes, so that nothing that was there before is used, and a failure takes back only
 * what this call has made.
 */
export async function createCopy(
  root: string,
  name: string,
  env: Readonly<Env>,
): Promise<CopyCreation> {
  const problem = copyNameProblem(name)
  if (problem !== null) return { status: 'failed', message: problem }

  const git = gitIn(root, env)
  const parent = copiesFolderOf(root)
  const folder = join(parent, name)
  const branch = copyBranchOf(name)
  const made: (() => Promise<unknown>)[] = []
  async function discard(): Promise<void> {
    for (const undo of made.splice(0).reverse()) {
      await undo().catch((error: unknown) => console.error(error))
    }
  }

  try {
    const head = await startingPoint(git, root)
    await assertFree(git, folder, branch)

    if (await makeFolder(parent, resolve(parent, '..'))) {
      // Only if it is empty, which `rmdir` sees to.
      made.push(() => rmdir(parent))
    }
    if (!(await lstat(parent)).isDirectory() || (await realpath(parent)) !== parent) {
      throw refusal(`„${parent}“ ist kein gewöhnlicher Ordner, dort legt Endurance nichts an.`)
    }
    if (!(await makeFolder(folder, parent))) {
      throw refusal(`Unter „${folder}“ liegt schon etwas. Bitte wähle einen anderen Namen.`)
    }
    // Empty until Git fills it, and Endurance has made it: whatever is in it is part of this.
    made.push(() => rm(folder, { recursive: true, force: true }))

    const failed = 'Die Kopie konnte nicht angelegt werden.'
    // Fails if the branch is there by now, which then stays as it is.
    await outputOf(git, ['branch', '--no-track', '--', branch, head], failed)
    // Only while it is where it was made: no commit can be lost.
    made.push(() => git(['update-ref', '-d', `refs/heads/${branch}`, head]))

    // After a failure, also after the time limit, Git takes back its own part itself.
    const added = await git(['worktree', 'add', '--', folder, branch], checkoutTimeoutMs)
    if (added.code !== 0) throw refusal(failed, added)
    // Only a worktree that this call has added. Forced, so that nothing of a checkout that
    // has only just been made, and that nobody has used, keeps it from going.
    made.push(() => git(['worktree', 'remove', '--force', '--', folder]))

    const adminDir = await gitDirNamedIn(folder)
    await writeFile(
      join(adminDir, noteName),
      `${JSON.stringify({ folder, repository: root, name })}\n`,
      { flag: 'wx' },
    )
    if (!(await readCopy(folder))) throw refusal(failed)
    return { status: 'created', folder, discard }
  } catch (error) {
    await discard()
    if (error instanceof Refusal) return { status: 'failed', message: error.message }
    console.error(error)
    return { status: 'failed', message: `Die Kopie konnte nicht angelegt werden.\n${String(error)}` }
  }
}

// --- What would be lost -------------------------------------------------------------------

/** Paths below the copy. A folder that is new or ignored as a whole ends in "/". */
export interface CopyLosses {
  changed: string[]
  untracked: string[]
  ignored: string[]
  /** Tracked files that Git was told to take as unchanged, so that it sees no change. */
  unwatched: string[]
}

export type CopyCheck =
  /** Removing it could lose what no question can make plain, so it is not offered. */
  | { kind: 'blocked'; reason: string }
  | {
      kind: 'removable'
      losses: CopyLosses
      /** The branch that Endurance made for the copy, if it is still there. */
      branch: string | null
      /** The branch of the repository's folder that has all its commits; it can then go. */
      mergedInto: string | null
    }

const blocked = (reason: string): CopyCheck => ({ kind: 'blocked', reason })

/** What a Git operation that is under way leaves in the folder of the worktree. */
const operations = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
]

async function statusOf(git: Git): Promise<Omit<CopyLosses, 'unwatched'> | null> {
  const result = await git([
    // Leaves the index alone, which another program may be using.
    '--no-optional-locks',
    'status',
    '--porcelain=v1',
    '-z',
    // Named here, because the settings can hide files.
    '--untracked-files=normal',
    '--ignored=traditional',
    '--ignore-submodules=none',
  ])
  if (result.code !== 0) return null
  const losses: Omit<CopyLosses, 'unwatched'> = { changed: [], untracked: [], ignored: [] }
  const entries = result.stdout.split('\0')
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] ?? ''
    if (entry === '') continue
    const state = entry.slice(0, 2)
    const path = entry.slice(3)
    if (state === '??') losses.untracked.push(path)
    else if (state === '!!') losses.ignored.push(path)
    else losses.changed.push(path)
    // A rename or copy is followed by the name that it had.
    if (/[RC]/.test(state)) index++
  }
  return losses
}

/** Files marked "assume unchanged" or "skip worktree" that are there. */
async function unwatchedIn(git: Git, folder: string): Promise<string[] | null> {
  const result = await git(['ls-files', '-v', '-z'])
  if (result.code !== 0) return null
  // A lower case letter means "assume unchanged", "S" means "skip worktree".
  const marked = result.stdout
    .split('\0')
    .filter((entry) => /^([a-z]|S) /.test(entry))
    .map((entry) => entry.slice(2))
  const there = await Promise.all(marked.map((path) => exists(join(folder, path))))
  return marked.filter((_, index) => there[index])
}

/** Whether the commit that is checked out would still be reachable without this worktree. */
async function isHeadKept(git: Git): Promise<boolean> {
  const onBranch = await git(['symbolic-ref', '--quiet', 'HEAD'])
  if (onBranch.code === 0) return true
  if (onBranch.code !== 1) return false
  const holders = await git([
    'for-each-ref',
    '--count=1',
    '--contains',
    'HEAD',
    'refs/heads',
    'refs/remotes',
    'refs/tags',
  ])
  return holders.code === 0 && holders.stdout.trim() !== ''
}

/** The branch of the repository's folder, if it has all commits of `branch`. */
async function mergeTarget(git: Git, branch: string): Promise<string | null> {
  const current = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const target = current.stdout.trim()
  if (current.code !== 0 || target === branch) return null
  const merged = await git([
    'merge-base',
    '--is-ancestor',
    `refs/heads/${branch}`,
    `refs/heads/${target}`,
  ])
  return merged.code === 0 ? target : null
}

/** What stands in the way of removing a copy, or what would go with it. */
export async function checkCopy(copy: Copy, env: Readonly<Env>): Promise<CopyCheck> {
  const unknown = 'Ihr Zustand ließ sich nicht prüfen.'
  try {
    const repository = gitIn(copy.repository, env)
    const inside = gitIn(copy.folder, env)

    const known = await worktreesOf(repository)
    const own = known?.find((each) => isSamePath(each.folder, copy.folder))
    if (!known || !own) return blocked('Git führt sie nicht als Kopie dieses Repositorys.')
    if (own.locked) return blocked('Sie ist gesperrt („git worktree lock“).')
    const nested = known.find(
      (each) => each !== own && isAtOrBelowPath(each.folder, copy.folder),
    )
    if (nested) return blocked(`In ihr liegt eine weitere Kopie: ${nested.folder}.`)

    for (const name of operations) {
      if (await exists(join(copy.adminDir, name))) {
        return blocked('In ihr läuft noch ein Git-Vorgang (Merge, Rebase oder Ähnliches).')
      }
    }
    // Git keeps the repositories of the submodules of a worktree with it, commits included.
    if (await exists(join(copy.adminDir, 'modules'))) {
      return blocked('Sie hat Submodule, deren Commits mit ihr verloren gehen könnten.')
    }
    if (!(await isHeadKept(inside))) {
      return blocked('Sie steht auf einem Commit, der in keinem Zweig liegt.')
    }

    const status = await statusOf(inside)
    const unwatched = await unwatchedIn(inside, copy.folder)
    if (!status || !unwatched) return blocked(unknown)

    const branch = copyBranchOf(copy.name)
    const found = await repository(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
    return {
      kind: 'removable',
      losses: { ...status, unwatched },
      branch: found.code === 0 ? branch : null,
      mergedInto: found.code === 0 ? await mergeTarget(repository, branch) : null,
    }
  } catch (error) {
    console.error(error)
    return blocked(unknown)
  }
}

// --- Removing one -------------------------------------------------------------------------

/**
 * Moves the copy to the Trash, so that nothing in it is gone for good, then has Git forget it.
 * The branch goes only if it is merged, which Git checks once more. Only right after
 * `readCopy` and `checkCopy` have passed. Resolves to what the user has to know, or null.
 */
export async function removeCopy(
  copy: Copy,
  mergedBranch: string | null,
  env: Readonly<Env>,
  trash: (path: string) => Promise<void>,
): Promise<string | null> {
  try {
    await trash(copy.folder)
  } catch (error) {
    console.error(error)
    return `Die Kopie „${copy.name}“ ließ sich nicht in den Papierkorb legen. Sie bleibt unter ${copy.folder}.`
  }
  const git = gitIn(copy.repository, env)
  // Only this worktree, never `prune`: others may be away just for now. Not forced.
  const forgotten = await git(['worktree', 'remove', '--', copy.folder])
  if (forgotten.code !== 0) {
    return (
      `Die Kopie „${copy.name}“ liegt im Papierkorb, aber Git führt sie noch ` +
      `(„git worktree list“).\n${forgotten.stderr.trim()}`
    )
  }
  if (mergedBranch === null) return null
  // `-d`, never `-D`: Git refuses a branch whose commits it would lose.
  const deleted = await git(['branch', '-d', '--', mergedBranch])
  return deleted.code === 0
    ? null
    : `Die Kopie „${copy.name}“ liegt im Papierkorb. Der Zweig ${mergedBranch} bleibt.\n${deleted.stderr.trim()}`
}
