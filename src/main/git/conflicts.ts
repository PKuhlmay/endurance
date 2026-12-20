/**
 * Conflicts (IDE-193): marking a conflicted file as resolved, and ending a merge, rebase,
 * cherry-pick, revert or `am` that is going on. Both change the repository, so they run as
 * operations; the second loses work, so it only runs after the user said yes in a native
 * question.
 */
import { readFile, stat } from 'node:fs/promises'
import { gitConflictChannels, type AbortResult, type ResolveResult } from '../../shared/git-conflicts'
import type { GitActivity } from '../../shared/git-commit'
import { hasCode } from '../files/errors'
import { activityOf } from './commit'
import type { GitContext } from './context'
import type { AskUser } from './questions'
import { errorDetail } from './run'
import { findChanges } from './status'

const isString = (value: unknown): value is string => typeof value === 'string'
const isActivity = (value: unknown): value is GitActivity =>
  value === 'merge' ||
  value === 'rebase' ||
  value === 'cherry-pick' ||
  value === 'revert' ||
  value === 'am'

/** More than this is not read for conflict markers: such a file is no text anyone resolves. */
const maxScannedBytes = 8 * 1024 * 1024

/**
 * Whether the text still holds the three lines that git writes around a conflict. A file that
 * only quotes one of them, in a document about git, does not.
 */
export function hasConflictMarkers(text: string): boolean {
  return /^<{7}(?: |\r?$)/m.test(text) && /^={7}\r?$/m.test(text) && /^>{7}(?: |\r?$)/m.test(text)
}

/** The text of the file at `path`, or null if there is none, or it is too big or no text. */
async function textAt(path: string): Promise<string | null> {
  try {
    const stats = await stat(path)
    if (!stats.isFile() || stats.size > maxScannedBytes) return null
    const content = await readFile(path)
    return content.includes(0) ? null : content.toString('utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw error
  }
}

/** The subcommand that ends each activity. */
const abortCommand = {
  merge: ['merge', '--abort'],
  rebase: ['rebase', '--abort'],
  'cherry-pick': ['cherry-pick', '--abort'],
  revert: ['revert', '--abort'],
  am: ['am', '--abort'],
} as const satisfies Record<GitActivity, readonly string[]>

export function registerGitConflicts(git: GitContext, ask: AskUser): void {
  const { ipc, projects, status, operations } = git

  /** Whether the user is being asked about a project: one question at a time each. */
  const asking = new Set<string>()

  async function markResolved(projectId: string, uiPath: string): Promise<ResolveResult> {
    const reading = await status.read(projectId)
    const [entry] = findChanges(reading, [uiPath]) ?? []
    if (!entry || !reading.repository) return { ok: false, reason: 'gone' }
    if (entry.change.kind !== 'conflicted') return { ok: false, reason: 'not-conflicted' }
    const file = await projects.resolveEntry(projectId, uiPath).catch(() => null)
    if (file === null) return { ok: false, reason: 'gone' }
    const text = await textAt(file)
    if (text !== null && hasConflictMarkers(text)) {
      const below = entry.path.slice(reading.repository.prefix.length)
      if (!(await ask({ kind: 'resolve-markers', path: below }))) {
        return { ok: false, reason: 'cancelled' }
      }
    }
    const outcome = await operations.run(projectId, async (operation) => {
      // The user took their time: it is a conflict still, or nothing is done.
      const now = await status.read(projectId)
      const again = findChanges(now, [uiPath])?.[0]
      if (again?.change.kind !== 'conflicted') return { ok: false, reason: 'not-conflicted' } as const
      const result = await operation.git(['--literal-pathspecs', 'add', '--', entry.path])
      if (result.failure === 'cancelled') return { ok: false, reason: 'unavailable' } as const
      if (result.failure !== null || result.code !== 0) {
        return { ok: false, reason: 'failed', detail: errorDetail(result) } as const
      }
      return { ok: true } as const
    })
    return outcome.status === 'done' ? outcome.value : { ok: false, reason: 'unavailable' }
  }

  async function abort(projectId: string, seen: GitActivity): Promise<AbortResult> {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return { ok: false, reason: 'unavailable' }
    const going = await activityOf(found.repository.gitDir)
    if (going === null) return { ok: false, reason: 'nothing' }
    if (going !== seen) return { ok: false, reason: 'changed', activity: going }
    if (!(await ask({ kind: 'abort', activity: seen }))) return { ok: false, reason: 'cancelled' }
    const outcome = await operations.run(projectId, async (operation) => {
      // Looked at again: the user took their time, and what runs now may be another thing.
      const now = await activityOf(operation.repository.gitDir)
      if (now === null) return { ok: false, reason: 'nothing' } as const
      if (now !== seen) return { ok: false, reason: 'changed', activity: now } as const
      const result = await operation.git([...abortCommand[seen]], { env: { LC_ALL: 'C' } })
      if (result.failure === 'cancelled') return { ok: false, reason: 'unavailable' } as const
      if (result.failure !== null || result.code !== 0) {
        return { ok: false, reason: 'failed', detail: errorDetail(result) } as const
      }
      return { ok: true } as const
    })
    return outcome.status === 'done' ? outcome.value : { ok: false, reason: 'unavailable' }
  }

  /** Runs `task` unless a question about the project is open already. */
  async function alone<Result>(
    projectId: string,
    busy: Result,
    task: () => Promise<Result>,
  ): Promise<Result> {
    if (asking.has(projectId)) return busy
    asking.add(projectId)
    try {
      return await task()
    } finally {
      asking.delete(projectId)
    }
  }

  ipc.handle(gitConflictChannels.activity, [isString], async (projectId) => {
    const found = await status.lookup(projectId)
    return found.kind === 'repository' ? activityOf(found.repository.gitDir) : null
  })
  ipc.handle(gitConflictChannels.resolve, [isString, isString], (projectId, path) =>
    alone<ResolveResult>(projectId, { ok: false, reason: 'cancelled' }, () =>
      markResolved(projectId, path),
    ),
  )
  ipc.handle(gitConflictChannels.abort, [isString, isActivity], (projectId, activity) =>
    alone<AbortResult>(projectId, { ok: false, reason: 'cancelled' }, () => abort(projectId, activity)),
  )
}
