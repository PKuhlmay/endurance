/**
 * "Verwerfen": gives one changed file back the state of the last commit. This destroys work, so
 * it only ever acts on a listed change, only after the user has agreed, and not at all if that
 * would reach anything but the chosen file. What is new goes to the Trash.
 */
import { lstat, readdir } from 'node:fs/promises'
import type { BigIntStats } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isDiscardable, type DiscardResult } from '../../shared/git'
import type { DiscardManyResult } from '../../shared/git-discard'
import { message } from '../../shared/i18n'
import { hasCode } from '../files/errors'
import { isSameFile } from '../projects/paths'
import type { GitContext } from './context'
import type { GitOperation } from './operations'
import type { AskUser, DiscardManyQuestion } from './questions'
import { projectPath, readGit, type Repository } from './repository'
import { DetailError, errorDetail } from './run'
import { findChanges, type ChangeEntry, type StatusReading } from './status'

export interface DiscardQuestion {
  /**
   * "restore": changes go. "undelete": a deleted file comes back. "replace": the file in place
   * goes to the Trash and the committed one comes back. "trash": a new file goes to the Trash.
   * "unstage": only what is staged goes. "rename": the old name comes back.
   */
  kind: 'restore' | 'undelete' | 'replace' | 'trash' | 'unstage' | 'rename'
  /** Below the project's folder. */
  path: string
  originalPath: string | null
}

export interface DiscardActions {
  /** Asks the user. */
  confirm(question: DiscardQuestion): Promise<boolean>
  trashItem(path: string): Promise<void>
}

export type Discard = (projectId: string, path: string) => Promise<DiscardResult>
export type DiscardMany = (projectId: string, paths: string[]) => Promise<DiscardManyResult>

/** One step. Paths are relative to the top of the working tree. */
type Step =
  /** Takes exactly this entry out of the index. The file stays. */
  | { do: 'unstage'; path: string }
  | { do: 'trash'; path: string }
  /** Restores from the last commit. With "worktree", the file comes from the index. */
  | { do: 'restore'; path: string; to: 'index' | 'worktree' | 'both' }

interface Plan {
  question: DiscardQuestion
  steps: Step[]
  /** Whether something goes for good that the Trash does not take: a staged state. */
  loses: boolean
  /** What the plan was made for. If it differs later, the user agreed to something else. */
  seen: string
}

type Refusal = 'gone' | 'not-possible' | 'in-the-way'

/** A path that a discard cannot be sure about. */
class Refused extends Error {
  constructor(readonly reason: Refusal) {
    super(reason)
  }
}

class StepFailed extends DetailError {}

/** In the spelling of the system: the Recycle Bin of Windows takes nothing else. */
const top = (repository: Repository, path: string): string => join(repository.top, path)

/**
 * What is at a path of the working tree, itself and no link followed. Null if there is
 * nothing. Refuses if a folder on the way is a file or a link: whatever is done to the path
 * would then be done to something else.
 */
async function lookAt(repository: Repository, path: string): Promise<BigIntStats | null> {
  const parts = path.split('/')
  let current = repository.top
  for (const [index, part] of parts.entries()) {
    current = `${current}/${part}`
    let stats: BigIntStats
    try {
      stats = await lstat(current, { bigint: true })
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null
      throw error
    }
    if (index === parts.length - 1) return stats
    if (!stats.isDirectory()) throw new Refused('in-the-way')
  }
  return null
}

/** Whether the last commit has exactly this file; a folder of that name does not count. */
async function isCommitted(
  repository: Repository,
  head: string | null,
  path: string,
): Promise<boolean> {
  if (head === null) return false
  const result = await readGit(repository, [
    '--literal-pathspecs',
    'ls-tree',
    '-z',
    head,
    '--',
    path,
  ])
  if (result.code !== 0) throw new StepFailed(errorDetail(result))
  const records = result.stdout.split('\0').filter(Boolean)
  if (records.length === 0) return false
  const [info = '', name] = (records[0] ?? '').split('\t')
  // A folder or a submodule in the last commit: restoring it would reach more than one file.
  if (records.length > 1 || name !== path || info.split(' ')[1] !== 'blob') {
    throw new Refused('in-the-way')
  }
  return true
}

/**
 * git restores by pathspec, which also matches what is below a path, and it makes room for
 * what it writes. So no other change may be below the path, or be a file on the way to it.
 */
function checkAlone(reading: StatusReading, own: ChangeEntry, path: string): void {
  for (const other of reading.entries.values()) {
    if (other === own) continue
    for (const theirs of [other.path, other.originalPath]) {
      if (theirs === null) continue
      if (theirs.startsWith(`${path}/`) || path.startsWith(`${theirs}/`)) {
        throw new Refused('in-the-way')
      }
    }
  }
}

/** git replaces an empty folder, and nothing is lost. One with content is refused. */
async function checkNoContent(repository: Repository, path: string): Promise<BigIntStats | null> {
  const stats = await lookAt(repository, path)
  if (stats?.isDirectory() && (await readdir(top(repository, path))).length > 0) {
    throw new Refused('in-the-way')
  }
  return stats?.isDirectory() ? null : stats
}

const marker = (stats: BigIntStats | null): string =>
  stats === null ? 'none' : `${stats.ino} ${stats.size} ${stats.mtimeNs} ${stats.mode}`

/** Whether the folder lists the file under exactly this name. A disk may ignore case. */
async function isListed(repository: Repository, path: string): Promise<boolean> {
  const names = await readdir(dirname(top(repository, path)))
  const wanted = basename(path).normalize('NFC')
  return names.some((name) => name.normalize('NFC') === wanted)
}

/**
 * The old name of a rename has to be free: what is there now is another change, or a file
 * that git does not even list.
 */
async function checkOldName(
  reading: StatusReading,
  repository: Repository,
  entry: ChangeEntry,
  original: string,
): Promise<void> {
  for (const other of reading.entries.values()) {
    if (other !== entry && other.path === original) throw new Refused('in-the-way')
  }
  checkAlone(reading, entry, original)
  const there = await checkNoContent(repository, original)
  if (there === null) return
  // On a disk that ignores case, a change of case finds the new file under the old name.
  const renamed = await lookAt(repository, entry.path)
  const isItself =
    renamed !== null && isSameFile(renamed, there) && !(await isListed(repository, original))
  if (!isItself) throw new Refused('in-the-way')
}

async function plan(reading: StatusReading, entry: ChangeEntry): Promise<Plan> {
  const { repository, status } = reading
  if (repository === null || status.kind !== 'repository') throw new Refused('gone')
  if (!isDiscardable(entry.change)) throw new Refused('not-possible')
  const { path, originalPath, xy } = entry
  const { head } = status
  const [index = '.', tree = '.'] = xy
  const isRename = (index === 'R' || tree === 'R') && originalPath !== null
  const isNew = xy === '??' || index === 'A' || index === 'C' || tree === 'A' || tree === 'C'
  const gone = tree === 'D'

  const below = (each: string): string => each.slice(repository.prefix.length)
  const describe = (kind: DiscardQuestion['kind']): DiscardQuestion => ({
    kind,
    path: below(path),
    originalPath: isRename ? below(originalPath) : null,
  })
  const seen = async (kind: DiscardQuestion['kind'], steps: Step[]): Promise<Plan> => {
    // Edits during the question change the size or the time.
    const files = await Promise.all(
      steps.map(async (step) => marker(await lookAt(repository, step.path).catch(() => null))),
    )
    // Staged content that differs from the file goes with the index: the Trash gets the file.
    const stagedDiffers = 'MT'.includes(index) && tree !== '.'
    return {
      question: describe(kind),
      steps,
      loses: kind === 'unstage' || ((kind === 'restore' || kind === 'undelete') && stagedDiffers),
      seen: JSON.stringify([kind, steps, xy, entry.untracked, head.commit, files]),
    }
  }

  /** The step for what is new at the path, if there is a file. */
  const trashNew = async (): Promise<Step[]> => {
    if (gone) return []
    const there = await lookAt(repository, path)
    if (there?.isDirectory()) throw new Refused('in-the-way')
    return there === null ? [] : [{ do: 'trash', path }]
  }

  if (isRename) {
    await checkOldName(reading, repository, entry, originalPath)
    const trash = await trashNew()
    const old: Step = (await isCommitted(repository, head.commit, originalPath))
      ? { do: 'restore', path: originalPath, to: 'both' }
      : { do: 'unstage', path: originalPath }
    // In this order: the index first, which fails without any harm if it is locked. The Trash
    // before the restore, because after a change of case both names are one file.
    return seen('rename', [{ do: 'unstage', path }, ...trash, old])
  }

  if (xy === '??') {
    const trash = await trashNew()
    if (trash.length === 0) throw new Refused('gone')
    return seen('trash', trash)
  }

  if (isNew) {
    const trash = await trashNew()
    return seen(trash.length === 0 ? 'unstage' : 'trash', [{ do: 'unstage', path }, ...trash])
  }

  // What is left was in the last commit.
  checkAlone(reading, entry, path)
  const there = await checkNoContent(repository, path)
  if (!(await isCommitted(repository, head.commit, path))) throw new Refused('not-possible')
  if (index === 'D' && there !== null) {
    // Under another spelling it is the file of another row.
    if (!(await isListed(repository, path))) throw new Refused('in-the-way')
    // The index no longer has the file, so git may not know what is there (it can be
    // ignored). Restoring would overwrite it without a trace.
    return seen('replace', [
      { do: 'restore', path, to: 'index' },
      { do: 'trash', path },
      { do: 'restore', path, to: 'worktree' },
    ])
  }
  if (gone && there !== null) throw new Refused('in-the-way')
  const deleted = entry.change.kind === 'deleted'
  if (deleted || there === null) {
    return seen(deleted ? 'undelete' : 'restore', [{ do: 'restore', path, to: 'both' }])
  }
  // What is in the file now goes to the Trash before it is overwritten (IDE-193). The index
  // goes first: it fails without any harm if it is locked, and the file is still where it was.
  return seen('restore', [
    { do: 'restore', path, to: 'index' },
    { do: 'trash', path },
    { do: 'restore', path, to: 'worktree' },
  ])
}

const restoreArgs = {
  index: ['--source=HEAD', '--staged'],
  worktree: ['--worktree'],
  both: ['--source=HEAD', '--staged', '--worktree'],
} as const

export function createDiscard(
  { projects, status, operations }: GitContext,
  actions: DiscardActions,
  ask: AskUser,
): { discard: Discard; discardMany: DiscardMany } {
  /** The projects with a question open: one at a time each, so that another is not held up. */
  const asking = new Set<string>()

  /** The plan for a path of the UI, made from a fresh status. */
  async function planFor(projectId: string, uiPath: string): Promise<Plan> {
    const reading = await status.read(projectId)
    // Only a path that git lists as changed gets any further: the page names nothing else.
    const [entry] = findChanges(reading, [uiPath]) ?? []
    if (!entry || !reading.repository) throw new Refused('gone')
    // And it has to lie inside the project, for the old name of a rename too.
    const paths = [uiPath]
    if (entry.originalPath !== null) {
      const original = projectPath(reading.repository, entry.originalPath)
      if (original !== null) paths.push(original)
      // A rename would bring the old file back, also if the row says "deleted". A copy does
      // not touch its source.
      else if (entry.xy.includes('R')) throw new Refused('not-possible')
    }
    for (const path of paths) {
      await projects.resolveEntry(projectId, path).catch((error: unknown) => {
        if (!projects.list().some(({ id }) => id === projectId)) throw error
        throw new Refused('in-the-way')
      })
    }
    return plan(reading, entry)
  }

  async function runStep(operation: GitOperation, step: Step): Promise<void> {
    if (step.do === 'trash') {
      // The last look before the file moves: nothing on the way may be a link by now.
      const there = await lookAt(operation.repository, step.path)
      if (there === null || there.isDirectory()) return
      await actions.trashItem(top(operation.repository, step.path))
      return
    }
    const result = await operation.git(
      step.do === 'unstage'
        ? // Takes a path as it is, never a pattern, and only this one entry.
          ['update-index', '--force-remove', '--', step.path]
        : [
            '--literal-pathspecs',
            'restore',
            ...restoreArgs[step.to],
            '--no-recurse-submodules',
            '--quiet',
            '--',
            step.path,
          ],
    )
    if (result.code !== 0) throw new StepFailed(errorDetail(result))
  }

  /** The steps of an agreed plan, one after the other, until one fails. */
  async function carryOut(operation: GitOperation, steps: Step[]): Promise<DiscardResult> {
    let trashed = false
    for (const step of steps) {
      if (operation.signal.aborted) {
        return { ok: false, reason: 'failed', detail: message('git.main.discardCancelled'), trashed }
      }
      try {
        await runStep(operation, step)
        trashed ||= step.do === 'trash'
      } catch (error) {
        console.error(error)
        // A step that git failed says why itself; any other error is the system's own words.
        const detail =
          error instanceof StepFailed ? error.detail : error instanceof Error ? error.message : null
        return { ok: false, reason: 'failed', detail, trashed }
      }
    }
    return { ok: true }
  }

  async function discard(projectId: string, path: string): Promise<DiscardResult> {
    const agreed = await planFor(projectId, path)
    if (!(await actions.confirm(agreed.question))) return { ok: false, reason: 'cancelled' }
    // Rejects if the project has been closed while the user took their time.
    await status.lookup(projectId)

    const outcome = await operations.run(projectId, async (operation) => {
      // Looked at again, with the repository locked: the user took their time.
      const now = await planFor(projectId, path)
      if (now.seen !== agreed.seen) return { ok: false, reason: 'changed' } as const
      return carryOut(operation, now.steps)
    })
    if (outcome.status === 'done') return outcome.value
    return { ok: false, reason: 'failed', detail: null, trashed: false }
  }

  /** Several files, one question (IDE-193). Each file is planned alone, as for a single one. */
  async function discardMany(projectId: string, paths: string[]): Promise<DiscardManyResult> {
    const chosen = [...new Set(paths)]
    const agreed: { path: string; plan: Plan }[] = []
    const skipped: string[] = []
    for (const path of chosen) {
      try {
        agreed.push({ path, plan: await planFor(projectId, path) })
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        skipped.push(path)
      }
    }
    if (agreed.length === 0) return { ok: false, reason: 'nothing' }
    const question: DiscardManyQuestion = {
      kind: 'discard-many',
      paths: agreed.map(({ plan }) => plan.question.path),
      trashed: agreed.filter(({ plan }) => plan.steps.some((step) => step.do === 'trash')).length,
      lost: agreed.filter(({ plan }) => plan.loses).length,
    }
    if (!(await ask(question))) return { ok: false, reason: 'cancelled' }
    // Rejects if the project has been closed while the user took their time.
    await status.lookup(projectId)

    const outcome = await operations.run(projectId, async (operation) => {
      // All looked at again, with the repository locked, before the first step: one that
      // changed while the user was asked means that nothing is done.
      for (const { path, plan: before } of agreed) {
        let now: Plan
        try {
          now = await planFor(projectId, path)
        } catch (error) {
          if (error instanceof Refused) return { ok: false, reason: 'changed' } as const
          throw error
        }
        if (now.seen !== before.seen) return { ok: false, reason: 'changed' } as const
      }
      let discarded = 0
      for (const { plan } of agreed) {
        const result = await carryOut(operation, plan.steps)
        if (!result.ok) {
          const detail = result.reason === 'failed' ? result.detail : null
          return { ok: false, reason: 'failed', detail, discarded } as const
        }
        discarded += 1
      }
      return { ok: true, discarded, skipped } as const
    })
    if (outcome.status === 'done') return outcome.value
    return { ok: false, reason: 'failed', detail: null, discarded: 0 }
  }

  /** Runs `task` unless a question about discarding in the project is open already. */
  async function alone<Result>(
    projectId: string,
    busy: Result,
    task: () => Promise<Result>,
    refused: (error: unknown) => Result,
  ): Promise<Result> {
    if (asking.has(projectId)) return busy
    asking.add(projectId)
    try {
      return await task()
    } catch (error) {
      return refused(error)
    } finally {
      asking.delete(projectId)
    }
  }

  return {
    discard: (projectId, path) =>
      alone<DiscardResult>(
        projectId,
        { ok: false, reason: 'busy' },
        () => discard(projectId, path),
        (error) => {
          if (error instanceof Refused) return { ok: false, reason: error.reason }
          if (error instanceof StepFailed) {
            return { ok: false, reason: 'failed', detail: error.detail, trashed: false }
          }
          throw error
        },
      ),
    discardMany: (projectId, paths) =>
      alone<DiscardManyResult>(
        projectId,
        { ok: false, reason: 'busy' },
        () => discardMany(projectId, paths),
        (error) => {
          if (error instanceof StepFailed) {
            return { ok: false, reason: 'failed', detail: error.detail, discarded: 0 }
          }
          throw error
        },
      ),
  }
}
