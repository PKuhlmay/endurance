/**
 * IDE-85, "Zu .gitignore hinzufügen". The one part that writes a file of the working tree on
 * its own: a line at the end of the `.gitignore` in the top folder of the repository that holds
 * the path (a nested repository or a submodule, if the path lies in one).
 */
import { appendFile, lstat, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { gitIgnoreChannels, type GitIgnoreResult } from '../../shared/git-ignore'
import { message } from '../../shared/i18n'
import { nativePath, relativePath } from '../../shared/paths'
import { hasCode } from '../files/errors'
import type { GitContext, RegisterGitPart } from './context'
import { appendixFor, ignoreLine } from './gitignore'
import { readGit, repositoryPath } from './repository'

const isString = (value: unknown): value is string => typeof value === 'string'

const notUntracked: GitIgnoreResult = { ok: false, reason: 'not-untracked', detail: null }

/** git writes names composed, the file tree has what is on disk. */
const sameName = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC')

/**
 * The entry that git lists for `path` among what it neither tracks nor ignores, as git spells it:
 * "name" for a file, "name/" for a folder that holds nothing tracked. Null if there is none, so
 * for a tracked file, an ignored one, a folder with tracked files in it, and a path that is gone.
 * What git lists below a folder (a file in an untracked folder) stands for itself.
 */
async function findUntracked(
  git: GitContext,
  projectId: string,
  path: string,
): Promise<{ entry: string; top: string } | null> {
  const found = await git.status.lookup(projectId)
  if (found.kind !== 'repository') return null
  const { repository } = found
  const outside = repositoryPath(repository, path)
  if (outside === null) return null

  // A nested repository or a submodule has its own `.gitignore`, and the outer repository knows
  // nothing of what is in it: ask the one that holds the folder of the path. The folder of an
  // inner repository itself stays with the outer one.
  const holder = await readGit({ ...repository, top: dirname(join(repository.top, outside)) }, [
    'rev-parse',
    '--show-toplevel',
  ])
  if (holder.code !== 0) return null
  const holderTop = nativePath(holder.stdout.replace(/\n$/, ''))
  const below = relative(repository.top, holderTop)
  if (below.startsWith('..') || isAbsolute(below)) return null
  const owner = below === '' ? repository : { ...repository, top: holderTop }
  // Spelled by the holder's own top, not cut from the outer path: the two may spell it differently.
  // With "/": it goes to git and is compared with what git prints.
  const inside = below === '' ? outside : relativePath(holderTop, join(repository.top, outside))
  if (inside === null) return null

  const result = await readGit(owner, [
    '--literal-pathspecs',
    'ls-files',
    '--others',
    '--exclude-standard',
    '--directory',
    '--no-empty-directory',
    '-z',
    '--',
    inside,
  ])
  if (result.code !== 0) return null
  const entry = result.stdout
    .split('\0')
    .find((record) => record !== '' && sameName(record.replace(/\/$/, ''), inside))
  return entry === undefined ? null : { entry, top: owner.top }
}

export async function addToGitignore(
  git: GitContext,
  projectId: string,
  path: string,
): Promise<GitIgnoreResult> {
  // The path comes from the UI: it has to lie inside the project.
  try {
    await git.projects.resolveEntry(projectId, path)
  } catch {
    return notUntracked
  }
  const found = await findUntracked(git, projectId, path)
  if (found === null) return notUntracked

  const isFolder = found.entry.endsWith('/')
  const line = ignoreLine(isFolder ? found.entry.slice(0, -1) : found.entry, isFolder)
  if (line === null) return { ok: false, reason: 'unusable-name', detail: null }

  const file = join(found.top, '.gitignore')
  try {
    let existing = ''
    try {
      // A link would lead the line somewhere else, and a folder cannot be written.
      if (!(await lstat(file)).isFile()) {
        return { ok: false, reason: 'failed', detail: message('git.main.gitignoreNotFile') }
      }
      existing = await readFile(file, 'utf8')
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error
    }
    const appendix = appendixFor(existing, line)
    if (appendix === null) return { ok: true, added: false }
    await appendFile(file, appendix)
  } catch (error) {
    console.error(error)
    return { ok: false, reason: 'failed', detail: error instanceof Error ? error.message : null }
  }
  // A .gitignore above the project's folder is not watched.
  git.status.refresh(projectId)
  return { ok: true, added: true }
}

export const registerGitIgnore: RegisterGitPart = (git) => {
  git.ipc.handle(gitIgnoreChannels.add, [isString, isString], (projectId, path) =>
    addToGitignore(git, projectId, path),
  )
}
