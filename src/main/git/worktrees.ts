/**
 * The worktrees of a project's repository: what `git worktree list` says, which of them
 * Endurance has made, and how many files are changed in each. Looking only: nothing here changes
 * a repository.
 */
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { gitWorktreesChannels, type Worktree, type WorktreeListing } from '../../shared/git-worktrees'
import { message, type LocalizedText } from '../../shared/i18n'
import { isSamePath, nativePath, relativePath, tildePath } from '../../shared/paths'
import { isWorktreeOf, readCopy } from '../claude/worktree'
import { uncommittedFiles } from './branches'
import type { GitContext, RegisterGitPart } from './context'
import { createLimit } from './limit'
import { readGit, type Repository } from './repository'
import { errorDetail } from './run'

const isString = (value: unknown): value is string => typeof value === 'string'

/** One record of `git worktree list --porcelain -z`. */
export interface ListedWorktree {
  folder: string
  /** The full id of the commit; null in a repository without one. */
  head: string | null
  /** The short name; null on no branch. */
  branch: string | null
  bare: boolean
  locked: boolean
  prunable: boolean
}

const localPrefix = 'refs/heads/'

/**
 * Reads the output of `git worktree list --porcelain -z`: per worktree a record of attributes
 * that each end with NUL, and an empty one after the record. A path or a reason may hold a line
 * break, which is why the NUL counts and not the line.
 */
export function parseWorktreeList(output: string): ListedWorktree[] {
  const found: ListedWorktree[] = []
  for (const field of output.split('\0')) {
    if (field.startsWith('worktree ')) {
      found.push({
        folder: nativePath(field.slice('worktree '.length)),
        head: null,
        branch: null,
        bare: false,
        locked: false,
        prunable: false,
      })
      continue
    }
    const last = found.at(-1)
    if (!last) continue
    if (field.startsWith('HEAD ')) {
      const id = field.slice('HEAD '.length)
      // A repository without a commit says 40 zeros.
      last.head = /^0+$/.test(id) ? null : id
    } else if (field.startsWith('branch ')) {
      const ref = field.slice('branch '.length)
      last.branch = ref.startsWith(localPrefix) ? ref.slice(localPrefix.length) : ref
    } else if (field === 'bare') {
      last.bare = true
    } else if (field === 'locked' || field.startsWith('locked ')) {
      last.locked = true
    } else if (field === 'prunable' || field.startsWith('prunable ')) {
      last.prunable = true
    }
  }
  return found
}

/**
 * How a folder is written in the window: below the project's folder relative to it, otherwise
 * with "~" for the home folder.
 */
export function displayPathOf(folder: string, projectRoot: string, home: string): string {
  return relativePath(projectRoot, folder) ?? tildePath(folder, home)
}

export type WorktreeRead =
  | {
      kind: 'worktrees'
      worktrees: Worktree[]
      /**
       * The folders among them that point back to this repository (IDE-138). The list comes from
       * files in the repository: a foreign one can name any folder in it. Only these are opened,
       * measured and asked with `git status`; the others are listed, so that the user sees them.
       */
      verified: ReadonlySet<string>
    }
  | { kind: 'error'; detail: LocalizedText }

/** The worktrees of the repository, the main one first, with what the UI needs to show them. */
export async function readWorktrees(
  repository: Repository,
  home = homedir(),
): Promise<WorktreeRead> {
  const result = await readGit(repository, ['worktree', 'list', '--porcelain', '-z'])
  if (result.code !== 0) return { kind: 'error', detail: errorDetail(result) }
  const listed = parseWorktreeList(result.stdout)
  const main = listed[0]
  const verified = new Set<string>()
  const worktrees = await Promise.all(
    listed
      // A bare repository has no files to look at.
      .filter((each) => !each.bare)
      .map(async (each): Promise<Worktree> => {
        const isMain = each === main
        // The project's own folder is where the user is; for the others, the folder has to say
        // that it belongs to this repository, as the repository says that it does.
        if (
          !each.prunable &&
          (isSamePath(each.folder, repository.top) ||
            (await isWorktreeOf(each.folder, repository.commonDir)))
        ) {
          verified.add(each.folder)
        }
        // The way Endurance makes copies puts a note into the worktree's git folder; it takes
        // the main folder to be where the copy came from.
        const copy = isMain || each.prunable ? null : await readCopy(each.folder)
        const made = copy !== null && main && isSamePath(copy.repository, main.folder) ? copy : null
        return {
          folder: each.folder,
          displayPath: displayPathOf(each.folder, repository.uiRoot, home),
          name: made?.name ?? basename(each.folder),
          branch: each.branch,
          commit: each.head === null ? null : each.head.slice(0, 7),
          isMain,
          here: isSamePath(each.folder, repository.top),
          locked: each.locked,
          missing: each.prunable,
          copy: made === null ? null : { name: made.name },
        }
      }),
  )
  return { kind: 'worktrees', worktrees: worktrees.sort(byKind), verified }
}

/**
 * The main folder first, then the copies of Endurance by name, then the strangers by folder, so
 * that those in one folder stand together. Git's own order follows the names of its inner
 * folders and says nothing a reader could use.
 */
function byKind(a: Worktree, b: Worktree): number {
  const rank = (worktree: Worktree): number => (worktree.isMain ? 0 : worktree.copy ? 1 : 2)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  const [one, other] = rank(a) === 1 ? [a.name, b.name] : [a.folder, b.folder]
  return one < other ? -1 : one > other ? 1 : 0
}

export const registerGitWorktrees: RegisterGitPart = ({ ipc, status }: GitContext) => {
  /** `git status` of a large working tree takes a while: not more than two at a time. */
  const limit = createLimit(2)

  /**
   * The list for the check of a folder: the window asks for the count of every worktree at once,
   * and each of them would list all worktrees and look at every one's notes again. For a moment
   * the answer is shared.
   */
  const lately = new Map<string, { at: number; listing: Promise<WorktreeRead> }>()
  function listedLately(repository: Repository): Promise<WorktreeRead> {
    const known = lately.get(repository.commonDir)
    if (known && Date.now() - known.at < 2000) return known.listing
    const listing = readWorktrees(repository)
    lately.set(repository.commonDir, { at: Date.now(), listing })
    // A failed read is not kept for the next one.
    void listing.then(
      (read) => read.kind === 'worktrees' || lately.delete(repository.commonDir),
      () => lately.delete(repository.commonDir),
    )
    return listing
  }

  ipc.handle(gitWorktreesChannels.list, [isString], async (projectId): Promise<WorktreeListing> => {
    const found = await status.lookup(projectId)
    if (found.kind === 'no-repository') return { kind: 'no-repository' }
    if (found.kind === 'git-missing') return { kind: 'error', detail: message('git.status.gitMissing') }
    if (found.kind === 'error') return { kind: 'error', detail: found.detail }
    const read = await readWorktrees(found.repository)
    // What the main process knows about each folder stays here.
    return read.kind === 'worktrees' ? { kind: 'worktrees', worktrees: read.worktrees } : read
  })

  ipc.handle(
    gitWorktreesChannels.changes,
    [isString, isString],
    async (projectId, folder): Promise<number | null> => {
      const found = await status.lookup(projectId)
      if (found.kind !== 'repository') return null
      const isVerified = (read: WorktreeRead): boolean =>
        read.kind === 'worktrees' && read.verified.has(folder)
      // Only a folder that git lists for this repository and that points back to it (IDE-138):
      // the page names nothing else. One that the shared list does not have may be newer than
      // it: then git is asked itself.
      if (!isVerified(await listedLately(found.repository))) {
        if (!isVerified(await readWorktrees(found.repository))) return null
      }
      // The filters that run in a worktree are those of its own config: the overrides are made
      // for its folder, not taken from the project's.
      const own =
        folder === found.repository.top ? found : await status.lookupFolder(projectId, folder)
      if (own.kind !== 'repository') return null
      return limit(() => uncommittedFiles(own.repository))
    },
  )
}
