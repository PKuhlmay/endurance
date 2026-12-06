/**
 * IDE-32, markers in the file tree and the editor. This is the one part that reads file content
 * from git: the last commit's version of a file, to compare the editor's text with.
 */
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { gitMarkersChannels } from '../../shared/git-markers'
import { maxOpenBytes } from '../../shared/editor'
import { decodeText } from '../editor/codec'
import type { GitContext, RegisterGitPart } from './context'
import { readGit, repositoryPath, type Repository } from './repository'

const isString = (value: unknown): value is string => typeof value === 'string'
const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

/** git writes the paths below the top in the spelling that it stores, which is composed. */
const sameName = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC')

interface TreeEntry {
  oid: string
  size: number
}

/**
 * What the last commit has at `path`: a regular file, which is the only thing that can be
 * compared. Null if there is none there (a link, a folder or a submodule does not count), and
 * `undefined` if git could not tell.
 */
async function findInLastCommit(
  repository: Repository,
  path: string,
): Promise<TreeEntry | null | undefined> {
  // `ls-tree` prints the entry itself: no content is read, so no program is asked to convert it.
  const result = await readGit(repository, [
    '--literal-pathspecs',
    'ls-tree',
    '-z',
    '-l',
    'HEAD',
    '--',
    path,
  ])
  if (result.code !== 0) {
    // A repository without a commit has no HEAD. Any other failure is not "nothing there".
    const head = await readGit(repository, ['rev-parse', '--verify', '--quiet', 'HEAD'])
    return head.code === 1 ? null : undefined
  }
  const records = result.stdout.split('\0').filter(Boolean)
  if (records.length !== 1) return null
  // "<mode> <type> <id> <size>\t<name>", the size padded with spaces.
  const [, mode, type, oid, size, name] =
    /^(\d+) (\w+) ([0-9a-f]+) +(\d+)\t(.*)$/s.exec(records[0] ?? '') ?? []
  if (!sameName(name ?? '', path) || type !== 'blob') return null
  if (mode !== '100644' && mode !== '100755') return null
  return oid === undefined || size === undefined ? null : { oid, size: Number(size) }
}

/** Whether git has the file or would take it: tracked, or untracked and not ignored. */
async function isKnown(repository: Repository, path: string): Promise<boolean> {
  const result = await readGit(repository, [
    '--literal-pathspecs',
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    path,
  ])
  return result.code === 0 && result.stdout.split('\0').some((name) => sameName(name, path))
}

/** The id git gives these bytes as a file, which shows that they were read without loss. */
const objectId = (length: number, bytes: Buffer): string =>
  createHash(length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')

/** What Git LFS keeps in the repository instead of the file. */
const isLfsPointer = (text: string): boolean =>
  text.startsWith('version https://git-lfs.github.com/spec/')

/** The file as the last commit has it, in the editor's terms; null if it cannot be compared. */
async function readBlob(repository: Repository, entry: TreeEntry): Promise<string | null> {
  if (entry.size > maxOpenBytes) return null
  // The raw object: `--textconv` and `--filters` would run programs of the repository.
  const result = await readGit(repository, ['cat-file', 'blob', entry.oid], {
    maxOutputBytes: maxOpenBytes + 1,
  })
  if (result.code !== 0) return null
  const bytes = Buffer.from(result.stdout, 'utf8')
  // The output came as text. If these bytes are not the blob, something was not UTF-8.
  if (objectId(entry.oid.length, bytes) !== entry.oid) return null
  const content = decodeText(bytes)
  if (typeof content === 'string' || isLfsPointer(content.text)) return null
  return content.text
}

export async function readCommittedText(
  git: GitContext,
  projectId: string,
  path: string,
  originalPath: string | null,
): Promise<string | null> {
  // Both paths come from the UI: they have to be inside the project, and the file is not a link.
  let location: string
  try {
    location = await git.projects.resolveEntry(projectId, path)
    if (originalPath !== null) await git.projects.resolveEntry(projectId, originalPath)
  } catch {
    return null
  }
  const found = await git.status.lookup(projectId)
  if (found.kind !== 'repository') return null
  const { repository } = found
  const current = repositoryPath(repository, path)
  const committed = repositoryPath(repository, originalPath ?? path)
  if (current === null || committed === null) return null
  try {
    // What the editor would read is the target, which is not what git has for a link.
    if ((await lstat(location)).isSymbolicLink()) return null
  } catch {
    // A file that is gone can still be compared with its last version.
  }

  const entry = await findInLastCommit(repository, committed)
  if (entry === undefined) return null
  if (entry !== null) return readBlob(repository, entry)
  // Not in the last commit: new, if git would take it, and nothing otherwise (ignored files).
  return (await isKnown(repository, current)) ? '' : null
}

export const registerGitMarkers: RegisterGitPart = (git) => {
  git.ipc.handle(
    gitMarkersChannels.committedText,
    [isString, isString, isStringOrNull],
    (projectId, path, originalPath) => readCommittedText(git, projectId, path, originalPath),
  )
}
