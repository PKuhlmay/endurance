/**
 * Commits the checked files, and only those. git's own partial commit (`commit -- paths`) takes
 * every path from the disk: it would put the content of a file back that `git rm --cached` took
 * out of the index, stumble over a change of case, and take a new file at the old name of a
 * rename. So the commit is made from a temporary index: HEAD, with exactly the checked changes
 * put in. The real index stays locked meanwhile and is only replaced when the commit is made,
 * so a commit that fails (a hook says no) leaves it as it was, byte for byte.
 */
import { copyFile, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isCheckable } from '../../shared/git'
import {
  gitCommitChannels,
  type CommitRequest,
  type CommitResult,
  type GitActivity,
} from '../../shared/git-commit'
import { message, type LocalizedText } from '../../shared/i18n'
import { hasCode } from '../files/errors'
import type { GitContext, RegisterGitPart } from './context'
import type { GitOperation } from './operations'
import { readGit } from './repository'
import { errorDetail, type GitRunResult } from './run'
import { findChanges, type ChangeEntry } from './status'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const changeKinds: readonly unknown[] = ['modified', 'added', 'deleted', 'renamed', 'conflicted']

const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

const isCommitRequest = (value: unknown): value is CommitRequest =>
  isObject(value) &&
  typeof value.projectId === 'string' &&
  typeof value.message === 'string' &&
  isObject(value.head) &&
  isStringOrNull(value.head.branch) &&
  isStringOrNull(value.head.commit) &&
  Array.isArray(value.changes) &&
  value.changes.every(
    (change: unknown) =>
      isObject(change) &&
      typeof change.path === 'string' &&
      changeKinds.includes(change.kind) &&
      isStringOrNull(change.originalPath),
  )

const failed = (detail: LocalizedText | null): CommitResult => ({
  ok: false,
  reason: 'failed',
  detail,
})

/** What git or a hook said, as text: no colors, no progress lines. Null if it said nothing. */
export function plainText(...parts: string[]): string | null {
  const text = parts
    .join('\n')
    // eslint-disable-next-line no-control-regex -- the escape sequences of colors and cursors
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
  return text === '' ? null : text
}

/** What a run said, or why it did not run to its end. */
function saidBy(result: GitRunResult): LocalizedText | null {
  if (result.failure !== null) return errorDetail(result)
  return plainText(result.stdout, result.stderr)
}

/** The message as git stores it: unchanged, with one line break at the end. */
export const storedMessage = (commitMessage: string): string =>
  `${commitMessage
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd()}\n`

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  )

/** A merge, rebase or the like that a commit of single files would break. */
export async function activityOf(gitDir: string): Promise<GitActivity | null> {
  const has = (name: string): Promise<boolean> => exists(join(gitDir, name))
  if (await has('rebase-merge')) return 'rebase'
  if (await has('rebase-apply')) return (await has('rebase-apply/applying')) ? 'am' : 'rebase'
  if (await has('MERGE_HEAD')) return 'merge'
  if (await has('CHERRY_PICK_HEAD')) return 'cherry-pick'
  if (await has('REVERT_HEAD')) return 'revert'
  const todo = await readFile(join(gitDir, 'sequencer', 'todo'), 'utf8').catch(() => null)
  if (todo === null) return null
  return /^\s*(?:revert|r)\s/m.test(todo) ? 'revert' : 'cherry-pick'
}

/**
 * The lock file of the index: while it exists, no other git changes the index, as with git's
 * own commit. It also goes when the operation is cancelled, at once: git itself has its signal
 * then, but this must not wait for it, and not outlive a quitting app.
 */
class IndexLock {
  held = true

  private constructor(
    readonly path: string,
    private readonly signal: AbortSignal,
  ) {
    signal.addEventListener('abort', this.release)
  }

  /** Null if there is a lock file already. */
  static async take(path: string, signal: AbortSignal): Promise<IndexLock | null> {
    try {
      await writeFile(path, '', { flag: 'wx' })
    } catch (error) {
      if (hasCode(error, 'EEXIST')) return null
      throw error
    }
    return new IndexLock(path, signal)
  }

  /** Replaces the index with this file, in one step, and lets go. Does nothing if let go. */
  replaceIndexWith(file: string, index: string): boolean {
    if (!this.held) return false
    renameSync(file, this.path)
    renameSync(this.path, index)
    this.held = false
    this.signal.removeEventListener('abort', this.release)
    return true
  }

  release = (): void => {
    if (!this.held) return
    this.held = false
    this.signal.removeEventListener('abort', this.release)
    rmSync(this.path, { force: true })
  }
}

interface Plan {
  /** Paths below the top of the working tree: what leaves the commit's tree. */
  removals: string[]
  /** What comes into it, from the disk. */
  additions: string[]
  /** Removed from the repository although a file is still there. */
  keptOnDisk: string[]
  /** Staged in part (IDE-190): these come from the index, not from the disk. */
  staged: string[]
}

/** What each checked change means for the tree of the commit. */
function planOf(entries: ChangeEntry[]): Plan {
  const removals = new Set<string>()
  const additions = new Set<string>()
  const staged: string[] = []
  const keptOnDisk: string[] = []
  for (const entry of entries) {
    const { xy, path, originalPath } = entry
    // A copy leaves its source where it is.
    if (xy.includes('R') && originalPath !== null) removals.add(originalPath)
    // What the user staged is what is committed, whatever the disk has on top of it: taking the
    // whole file would commit lines that were left out on purpose.
    if (entry.change.partlyStaged) {
      staged.push(path)
      continue
    }
    // What the index has deleted is committed as deleted, also where a file is still lying.
    // That is what `git rm --cached` is for. What is not listed (ignored) must never come back.
    if (entry.change.kind === 'deleted' || xy.startsWith('D')) {
      removals.add(path)
      if (xy.startsWith('D') && entry.untracked) keptOnDisk.push(path)
    } else {
      additions.add(path)
    }
  }
  // A removal first, so that a new file may take the old name.
  return { removals: [...removals], additions: [...additions], keptOnDisk, staged }
}

const nulls = (paths: readonly string[]): string => paths.map((path) => `${path}\0`).join('')

/** The paths that a raw diff names, with git's own record of what the first side has. */
function parseRaw(output: string): { path: string; mode: string; id: string }[] {
  const parts = output.split('\0')
  const records: { path: string; mode: string; id: string }[] = []
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const [mode = '', , id = ''] = (parts[index] ?? '').slice(1).split(' ')
    records.push({ path: parts[index + 1] ?? '', mode, id })
  }
  return records
}

async function commitTask(
  { status }: GitContext,
  operation: GitOperation,
  request: CommitRequest,
): Promise<CommitResult> {
  const { repository, signal } = operation
  const indexFile = join(repository.gitDir, 'index')

  const activity = await activityOf(repository.gitDir)
  if (activity !== null) return { ok: false, reason: 'in-progress', activity }

  const lock = await IndexLock.take(`${indexFile}.lock`, signal)
  if (lock === null) return { ok: false, reason: 'locked', lockFile: `${indexFile}.lock` }
  // Everything after the lock is taken is inside the `try`: the lock goes on every way out,
  // also when the folder cannot be made (disk full, no permission, too many files open).
  let work: string | null = null
  try {
    work = await mkdtemp(join(repository.gitDir, 'endurance-commit-'))
    return await commitLocked(status, operation, lock, work, request)
  } finally {
    lock.release()
    // The commit may be made by now: a folder that cannot be removed (EBUSY) is not its failure.
    if (work !== null) {
      await rm(work, { recursive: true, force: true }).catch((error: unknown) => {
        console.error(error)
      })
    }
  }
}

async function commitLocked(
  status: GitContext['status'],
  operation: GitOperation,
  lock: IndexLock,
  work: string,
  request: CommitRequest,
): Promise<CommitResult> {
  const { repository, signal } = operation
  const indexFile = join(repository.gitDir, 'index')

  // What the repository is now, under the lock: nothing can change it but this.
  const reading = await status.read(request.projectId)
  if (reading.status.kind !== 'repository') return { ok: false, reason: 'unavailable' }
  const { head } = reading.status
  if (
    head.branch !== request.head.branch ||
    (head.branch === null && head.commit !== request.head.commit)
  ) {
    return { ok: false, reason: 'head-moved' }
  }

  const conflicts = await readGit(repository, ['ls-files', '--unmerged', '-z'])
  if (conflicts.code !== 0) return failed(saidBy(conflicts))
  if (conflicts.stdout !== '') return { ok: false, reason: 'conflicts' }

  // Every change has to be what the user saw: a file that is another kind of change now, or
  // none, would otherwise be committed as something nobody looked at.
  const entries: ChangeEntry[] = []
  const different: string[] = []
  for (const { path, kind, originalPath } of request.changes) {
    const [entry] = findChanges(reading, [path]) ?? []
    if (
      entry &&
      isCheckable(entry.change) &&
      entry.change.kind === kind &&
      entry.change.originalPath === originalPath
    ) {
      if (!entries.includes(entry)) entries.push(entry)
    } else {
      different.push(path)
    }
  }
  if (different.length > 0) return { ok: false, reason: 'changed', paths: different }

  const { removals, additions, keptOnDisk, staged } = planOf(entries)

  // The temporary index: HEAD, as the real index knows it (so git need not read every file
  // again), with the checked changes put in.
  const temporary = join(work, 'index')
  const own = { env: { GIT_INDEX_FILE: temporary } }
  const step = async (
    args: string[],
    input?: string,
    env = own,
  ): Promise<LocalizedText | null> => {
    const result = await operation.git(args, { ...env, input })
    return result.code === 0 ? null : (saidBy(result) ?? message('git.main.exited'))
  }
  let problem: LocalizedText | null
  if (head.commit === null) {
    problem = await step(['read-tree', '--empty'])
  } else {
    await copyIndex(indexFile, temporary).catch((error: unknown) => {
      if (!hasCode(error, 'ENOENT')) throw error
    })
    problem = await step(['read-tree', '--reset', head.commit])
  }
  if (problem === null && removals.length > 0) {
    problem = await step(['update-index', '--force-remove', '-z', '--stdin'], nulls(removals))
  }
  // Without --add --remove: a file that is gone by now, or became a folder, is an error.
  if (problem === null && additions.length > 0) {
    problem = await step(['update-index', '--add', '-z', '--stdin'], nulls(additions))
  }
  if (problem === null && staged.length > 0) {
    // The real index is only read: its entries of these files go into the temporary one as they are.
    const entriesOfIndex = await readGit(repository, [
      '--literal-pathspecs',
      'ls-files',
      '--stage',
      '-z',
      '--',
      ...staged,
    ])
    if (entriesOfIndex.code !== 0) return failed(saidBy(entriesOfIndex))
    const found = entriesOfIndex.stdout.split('\0').filter(Boolean)
    if (found.length !== staged.length) {
      const paths = entries.filter(({ change }) => change.partlyStaged).map(({ change }) => change.path)
      return { ok: false, reason: 'changed', paths }
    }
    problem = await step(['update-index', '-z', '--index-info'], entriesOfIndex.stdout)
  }
  if (problem !== null) return signal.aborted ? cancelled : failed(problem)

  // Whether the commit would hold anything. What git fails at is not an answer.
  let differs: boolean
  if (head.commit === null) {
    const listed = await operation.git(['ls-files', '--cached', '-z'], own)
    if (listed.code !== 0) return signal.aborted ? cancelled : failed(saidBy(listed) ?? message('git.main.exited'))
    differs = listed.stdout !== ''
  } else {
    const compared = await operation.git(
      ['diff-index', '--cached', '--quiet', '--ignore-submodules=none', head.commit],
      own,
    )
    // 1 means that there is a difference, any other code but 0 that git failed.
    if (compared.code !== 0 && compared.code !== 1) {
      return signal.aborted ? cancelled : failed(saidBy(compared) ?? message('git.main.exited'))
    }
    differs = compared.code === 1
  }
  if (!differs) return { ok: false, reason: 'nothing-to-commit' }

  const made = await operation.git(['commit', '--cleanup=verbatim', '--file=-'], {
    ...own,
    input: storedMessage(request.message),
  })

  // Even a commit that did not end well (cut off in a hook after the fact) may exist.
  const now = await readGit(repository, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  const commit = now.code === 0 ? now.stdout.trim() : null
  if (commit === null || commit === head.commit) {
    if (signal.aborted) return cancelled
    return failed(saidBy(made))
  }

  const outcome = await updateIndex(operation, lock, work, commit, [...removals, ...additions])
  return {
    ok: true,
    commit,
    addedByHooks: outcome.committed.filter(
      (path) =>
        !removals.includes(path) && !additions.includes(path) && !staged.includes(path),
    ),
    keptOnDisk,
    partlyStaged: staged,
    indexProblem: outcome.problem,
  }
}

const cancelled: CommitResult = { ok: false, reason: 'cancelled' }

/**
 * Copies an index and keeps its time. Git trusts what the index says about a file only if the file
 * is older than the index: a copy that looks newer than the original lets git overlook a change of
 * the same size made in the same second as the checkout or the last add. Cut to whole seconds,
 * which can only make git look at a file once more.
 */
async function copyIndex(from: string, to: string): Promise<void> {
  const { atimeMs, mtimeMs } = await stat(from)
  await copyFile(from, to)
  await utimes(to, Math.floor(atimeMs / 1000), Math.floor(mtimeMs / 1000))
}

/**
 * The commit is made. The real index still has the old state of the files of the commit: bring
 * them to what the commit has (hooks may have changed them too), and replace the index in one
 * step.
 */
async function updateIndex(
  operation: GitOperation,
  lock: IndexLock,
  work: string,
  commit: string,
  chosen: string[],
): Promise<{ committed: string[]; problem: LocalizedText | null }> {
  const { repository } = operation
  const indexFile = join(repository.gitDir, 'index')
  const next = join(work, 'next')
  const own = { env: { GIT_INDEX_FILE: next } }
  const sorry = (detail: LocalizedText | null): { committed: string[]; problem: LocalizedText } => ({
    committed: [],
    problem: detail ?? message('git.main.exited'),
  })

  const files = await readGit(repository, [
    'diff-tree',
    '-r',
    '-z',
    '--root',
    '--no-renames',
    '--no-commit-id',
    '--name-only',
    commit,
  ])
  if (files.code !== 0) return sorry(saidBy(files))
  const committed = files.stdout.split('\0').filter(Boolean)
  const affected = new Set([...chosen, ...committed])

  try {
    await copyIndex(indexFile, next)
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) return sorry(error instanceof Error ? error.message : null)
  }
  // What the index differs in from the commit, with the commit's side of it.
  const raw = await operation.git(
    [
      'diff-index',
      '--cached',
      '--raw',
      '-z',
      '--no-renames',
      '--no-abbrev',
      '--ignore-submodules=none',
      '--ita-visible-in-index',
      commit,
    ],
    own,
  )
  if (raw.code !== 0) return { ...sorry(saidBy(raw)), committed }
  const lines = parseRaw(raw.stdout)
    .filter(({ path }) => affected.has(path))
    .map(({ path, mode, id }) => ({ path, text: `${mode === '000000' ? 0 : mode} ${id}\t${path}\0` }))
  // Removals first: a folder may take the place of a file.
  const text = [...lines.filter((line) => line.text.startsWith('0 ')), ...lines.filter((line) => !line.text.startsWith('0 '))]
    .map((line) => line.text)
    .join('')
  if (text !== '') {
    const result = await operation.git(['update-index', '-z', '--index-info'], { ...own, input: text })
    if (result.code !== 0) return { ...sorry(saidBy(result)), committed }
  }
  // The stat data of what is new, so that git need not read those files again.
  await operation.git(['update-index', '-q', '--refresh'], own)
  try {
    if (!lock.replaceIndexWith(next, indexFile)) {
      return { committed, problem: message('git.main.indexCancelled') }
    }
  } catch (error) {
    return {
      committed,
      problem: error instanceof Error ? error.message : message('git.main.indexNotReplaced'),
    }
  }
  return { committed, problem: null }
}

export const registerGitCommit: RegisterGitPart = (git) => {
  git.ipc.handle(gitCommitChannels.commit, [isCommitRequest], async (request) => {
    if (request.message.trim() === '') return { ok: false, reason: 'empty-message' } as const
    if (request.changes.length === 0) return { ok: false, reason: 'nothing-checked' } as const
    // Rejects if the project is not open.
    await git.status.lookup(request.projectId)
    const outcome = await git.operations.run(request.projectId, async (operation) => {
      try {
        return await commitTask(git, operation, request)
      } catch (error) {
        if (operation.signal.aborted) return cancelled
        console.error(error)
        return failed(error instanceof Error ? error.message : null)
      }
    })
    switch (outcome.status) {
      case 'done':
        return outcome.value
      case 'cancelled':
        return cancelled
      default:
        return { ok: false, reason: 'unavailable' } as const
    }
  })
}
