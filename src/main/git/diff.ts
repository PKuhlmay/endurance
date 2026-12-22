/**
 * IDE-33, the side-by-side view: reads the two versions of a file. It only looks. Committed
 * content is taken as git stores it (`cat-file`), so no filter, text conversion or diff
 * program ever runs, and the file on disk is read without following a link.
 */
import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, readdir, readlink } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { FileText } from '../../shared/editor'
import {
  gitDiffChannels,
  isCommitId,
  maxDiffBytes,
  maxDiffLines,
  type DiffNote,
  type DiffRefusal,
  type GitDiffRequest,
  type DiffResult,
} from '../../shared/git-diff'
import { message } from '../../shared/i18n'
import { decodeText } from '../editor/codec'
import { hasCode } from '../files/errors'
import { isCleanPath } from '../projects/paths'
import type { GitContext, RegisterGitPart } from './context'
import { readGit, remembered, repositoryPath, type Repository } from './repository'
import { DetailError, errorDetail, readerDetail } from './run'
import { findChanges } from './status'
import { parseStatus } from './status-parse'

const linkMode = '120000'
const lfsPointer = 'version https://git-lfs.github.com/spec/v1\n'
/** Git LFS keeps its pointers this small. */
const maxPointerBytes = 1024

class Refused extends Error {
  constructor(readonly reason: DiffRefusal) {
    super(reason)
  }
}

/** The detail is what the user gets to read. */
class Failed extends DetailError {}

/** One version of a file. */
interface Version {
  /** As git writes it: "100644", "100755" or "120000" for a link. */
  mode: string
  file: FileText
}

/** What a path of the UI means, to git and on disk. */
interface Place {
  uiPath: string
  /** Relative to the top of the working tree. */
  path: string
  /**
   * Where to read the file or link that is at the path. Null if there is none, as git sees it:
   * also behind a link, and for a folder.
   */
  location: string | null
  stats: BigIntStats | null
}

/** Whether the folder lists the entry under exactly this name. A disk may ignore case. */
async function isListed(entry: string): Promise<boolean> {
  const wanted = basename(entry).normalize('NFC')
  const names = await readdir(dirname(entry))
  return names.some((name) => name.normalize('NFC') === wanted)
}

/**
 * The check of a path that the UI names. Walks down from the top of the working tree without
 * following any link, and has the registry check how far it got.
 */
async function placeOf(
  { projects }: GitContext,
  repository: Repository,
  uiPath: string,
): Promise<Place> {
  const path = isCleanPath(uiPath) ? repositoryPath(repository, uiPath) : null
  if (path === null) throw new Refused('no-access')
  const parts = path.split('/')
  const nothing: Place = { uiPath, path, location: null, stats: null }
  /** The part of `uiPath` up to the entry `depth` parts below the top. */
  const upTo = (depth: number): string => {
    const below = parts.slice(depth).join('/')
    return below === '' ? uiPath : uiPath.slice(0, -(below.length + 1))
  }
  const check = (entry: string): Promise<string> =>
    projects.resolveEntry(repository.projectId, entry).catch(() => {
      throw new Refused('no-access')
    })

  let current = repository.top
  for (const [index, part] of parts.entries()) {
    current = `${current}/${part}`
    let stats: BigIntStats
    try {
      stats = await lstat(current, { bigint: true })
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw new Refused('no-access')
      await check(uiPath)
      return nothing
    }
    if (index < parts.length - 1) {
      if (stats.isDirectory()) continue
      // A file or a link where a folder was: what is behind it is not this file.
      await check(upTo(index + 1))
      return nothing
    }
    const location = await check(uiPath)
    if (stats.isDirectory() || !(await isListed(current))) return nothing
    return { uiPath, path, location, stats }
  }
  return nothing
}

function textOf(bytes: Buffer): FileText {
  if (bytes.length > maxDiffBytes) throw new Refused('too-large')
  const decoded = decodeText(bytes)
  if (typeof decoded === 'string') throw new Refused(decoded)
  let lines = 1
  for (let at = decoded.text.indexOf('\n'); at >= 0; at = decoded.text.indexOf('\n', at + 1)) {
    lines++
  }
  if (lines > maxDiffLines) throw new Refused('too-large')
  if (bytes.length < maxPointerBytes && decoded.text.startsWith(lfsPointer)) {
    throw new Refused('lfs')
  }
  return decoded
}

/** The file as it is on disk. A link is its target, as git stores it. */
async function versionOnDisk({ location, stats }: Place): Promise<Version | null> {
  if (location === null || stats === null) return null
  try {
    if (stats.isSymbolicLink()) {
      const target = await readlink(location, { encoding: 'buffer' })
      return { mode: linkMode, file: textOf(target) }
    }
    // Non-blocking, or opening a named pipe would wait for someone to write into it.
    const handle = await open(
      location,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    )
    try {
      const now = await handle.stat()
      if (!now.isFile()) throw new Refused('not-a-file')
      if (now.size > maxDiffBytes) throw new Refused('too-large')
      const mode = now.mode & 0o100 ? '100755' : '100644'
      return { mode, file: textOf(await handle.readFile()) }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (error instanceof Refused) throw error
    // Gone in this moment: the next look will tell.
    if (hasCode(error, 'ENOENT')) return null
    throw new Refused(stats.isFile() ? 'no-access' : 'not-a-file')
  }
}

interface TreeEntry {
  mode: string
  type: string
  oid: string
}

/** What a commit has at exactly this path. The tree is walked entry by entry (`object-reader.ts`). */
async function treeEntry(
  repository: Repository,
  commit: string,
  path: string,
): Promise<TreeEntry | null> {
  let item
  try {
    item = await repository.objects.entryAt(`${commit}^{tree}`, path)
  } catch (error) {
    throw new Failed(readerDetail(error))
  }
  if (item === undefined) throw new Failed(message('git.main.objectMissing'))
  // A folder: no file of this name.
  if (item === null || item.mode === '40000') return null
  return { mode: item.mode, type: item.mode === '160000' ? 'commit' : 'blob', oid: item.oid }
}

/** The content as git stores it: no filter and no text conversion has a say. */
async function versionOf(repository: Repository, entry: TreeEntry | null): Promise<Version | null> {
  if (entry === null) return null
  if (entry.type !== 'blob') throw new Refused('submodule')
  let object
  try {
    // Larger than the comparison takes: the answer comes without the content.
    object = await repository.objects.read(entry.oid, maxDiffBytes)
  } catch (error) {
    throw new Failed(readerDetail(error))
  }
  if (object?.type !== 'blob') throw new Failed(message('git.main.objectMissing'))
  if (object.content === null) throw new Refused('too-large')
  return { mode: entry.mode, file: textOf(object.content) }
}

/** What differs besides the text. */
function notesOn(before: Version | null, after: Version | null): DiffNote[] {
  const notes: DiffNote[] = []
  if (before?.mode === linkMode || after?.mode === linkMode) notes.push({ kind: 'link' })
  if (before === null || after === null) return notes
  if (before.mode !== after.mode && before.mode !== linkMode && after.mode !== linkMode) {
    notes.push({ kind: 'mode', executable: after.mode === '100755' })
  }
  if (before.file.bom !== after.file.bom) {
    notes.push({ kind: 'byte-order-mark', added: after.file.bom })
  }
  // A file without a line break has no kind of line ending.
  const hasBreak = ({ file }: Version): boolean => file.text.includes('\n')
  if (before.file.eol !== after.file.eol && hasBreak(before) && hasBreak(after)) {
    notes.push({ kind: 'line-endings', before: before.file.eol, after: after.file.eol })
  }
  return notes
}

/** Both sides, with what was known about the change before they were read. */
function compared(
  before: Version | null,
  after: Version | null,
  known: readonly DiffNote[],
  onDisk: boolean,
): DiffResult {
  return {
    kind: 'compared',
    before: before?.file.text ?? null,
    after: after?.file.text ?? null,
    notes: [...known, ...notesOn(before, after)],
    onDisk,
  }
}

/**
 * The file on disk against the last commit. Only what git lists as changed is read, so the
 * page gets at no other file this way.
 */
async function compareWorkingTree(
  git: GitContext,
  repository: Repository,
  place: Place,
  original: Place | null,
  known: DiffNote[],
): Promise<DiffResult> {
  const onDisk = place.location !== null
  // Both names, or git cannot see a rename.
  const paths = original === null ? [place.path] : [place.path, original.path]
  const status = await readGit(repository, [
    '--literal-pathspecs',
    'status',
    '--porcelain=v2',
    '--branch',
    '--no-ahead-behind',
    '-z',
    '--untracked-files=all',
    '--find-renames',
    '--ignore-submodules=dirty',
    '--',
    ...paths,
  ])
  if (status.code !== 0) throw new Failed(errorDetail(status))
  const { head, records } = parseStatus(status.stdout)
  // A pathspec also matches what is below a folder of that name. On a Mac git prints a name in
  // its composed form, and the disk may have given it in the decomposed one.
  const wanted = place.path.normalize('NFC')
  const own = records.filter((record) => {
    const path = record.path.normalize('NFC')
    return path === wanted || path === `${wanted}/`
  })
  if (own.length === 0) return { kind: 'unchanged', onDisk }
  if (own.some((record) => record.path.endsWith('/'))) throw new Refused('nested')
  if (own.some((record) => record.submodule)) throw new Refused('submodule')
  if (own.some((record) => record.type === 'unmerged')) known.push({ kind: 'conflict' })

  const committed = async (path: string | null | undefined): Promise<TreeEntry | null> =>
    head.commit === null || path === null || path === undefined
      ? null
      : treeEntry(repository, head.commit, path)
  const renamedFrom = own.find((record) => record.xy.includes('R'))?.originalPath
  // The old name from the UI may be old news, so the file's own name comes first.
  let entry = renamedFrom
    ? await committed(renamedFrom)
    : ((await committed(place.path)) ?? (await committed(original?.path)))

  const after = await versionOnDisk(place)
  if (entry === null && after === null && original === null) {
    // Renamed and then deleted: only the whole status still knows the old name.
    const reading = await git.status.read(repository.projectId)
    entry = await committed(findChanges(reading, [place.uiPath])?.[0]?.originalPath)
  }
  const before = await versionOf(repository, entry)
  return compared(before, await withTrustedMode(repository, before, after), known, onDisk)
}

/**
 * The file on disk with the mode that git would see. Where `core.fileMode` is off (a disk without
 * permission bits, and every checkout on Windows) the bits of the disk say nothing, and git
 * keeps the committed mode: so does the comparison, instead of "no longer executable" for each
 * executable file.
 */
async function withTrustedMode(
  repository: Repository,
  before: Version | null,
  after: Version | null,
): Promise<Version | null> {
  if (before === null || after === null) return after
  if (before.mode === linkMode || after.mode === linkMode) return after
  // The config does not change as long as the repository is the one that was found (IDE-180).
  const off = await remembered(repository, 'core.filemode=false', async () => {
    const setting = await readGit(repository, ['config', '--type=bool', '--get', 'core.filemode'])
    // 1: not set, which is "on" for git.
    return setting.code === 0 && setting.stdout.trim() === 'false'
  })
  return off ? { ...after, mode: before.mode } : after
}

/**
 * The commit that the digits from the UI stand for, with the parents that it stores, and whether
 * the first of them is there. Stored, not as `log` sees it: a shallow clone would otherwise pass
 * the commit off as the first one.
 */
async function storedCommit(
  repository: Repository,
  id: string,
): Promise<{ commit: string; parents: string[]; parentThere: boolean }> {
  try {
    const stored = await repository.objects.read(`${id}^{commit}`)
    // git also takes the digits for the name of a branch or tag; then the id is another one.
    if (stored?.type !== 'commit' || stored.content === null || !stored.oid.startsWith(id.toLowerCase())) {
      throw new Failed(message('git.main.commitMissing'))
    }
    const [header = ''] = stored.content.toString('utf8').split('\n\n', 1)
    const parents = header
      .split('\n')
      .filter((line) => line.startsWith('parent '))
      .map((line) => line.slice('parent '.length))
    const [first] = parents
    // No content is wanted: only whether the commit is there.
    const parentThere = first === undefined || (await repository.objects.read(`${first}^{commit}`, 0)) !== null
    return { commit: stored.oid, parents, parentThere }
  } catch (error) {
    throw error instanceof Failed ? error : new Failed(readerDetail(error))
  }
}

/** A file as a commit changed it. */
async function compareCommit(
  repository: Repository,
  id: string,
  place: Place,
  original: Place | null,
  known: DiffNote[],
): Promise<DiffResult> {
  const onDisk = place.location !== null
  const { commit, parents, parentThere } = await storedCommit(repository, id)
  if (!parentThere) throw new Failed(message('git.main.parentMissing'))
  const [parent] = parents

  const before =
    parent === undefined
      ? null
      : await treeEntry(repository, parent, original?.path ?? place.path)
  const after = await treeEntry(repository, commit, place.path)
  const untouched =
    original === null && before?.oid === after?.oid && before?.mode === after?.mode
  if (untouched || (before === null && after === null)) return { kind: 'unchanged', onDisk }

  if (parents.length > 1) known.push({ kind: 'merge' })
  if (parent === undefined) known.push({ kind: 'first-commit' })
  return compared(
    await versionOf(repository, before),
    await versionOf(repository, after),
    known,
    onDisk,
  )
}

async function readDiff(git: GitContext, request: GitDiffRequest): Promise<DiffResult> {
  const found = await git.status.lookup(request.projectId)
  if (found.kind !== 'repository') {
    const detail =
      found.kind === 'error'
        ? found.detail
        : found.kind === 'git-missing'
          ? message('git.status.gitMissing')
          : message('git.status.noRepository')
    return { kind: 'failed', detail, onDisk: false }
  }
  const { repository } = found
  const known: DiffNote[] = []
  let onDisk = false
  try {
    // Both paths are checked before either one reaches git.
    const place = await placeOf(git, repository, request.path)
    const original =
      request.originalPath === null
        ? null
        : await placeOf(git, repository, request.originalPath)
    onDisk = place.location !== null
    return request.kind === 'commit'
      ? await compareCommit(repository, request.commit, place, original, known)
      : await compareWorkingTree(git, repository, place, original, known)
  } catch (error) {
    if (error instanceof Refused) {
      return { kind: 'refused', reason: error.reason, notes: known, onDisk }
    }
    if (error instanceof Failed) return { kind: 'failed', detail: error.detail, onDisk }
    throw error
  }
}

const isString = (value: unknown): value is string => typeof value === 'string'

function isDiffRequest(value: unknown): value is GitDiffRequest {
  if (typeof value !== 'object' || value === null) return false
  const { kind, projectId, path, originalPath, commit } = value as Record<string, unknown>
  if (!isString(projectId) || !isString(path)) return false
  if (originalPath !== null && !isString(originalPath)) return false
  if (kind === 'working-tree') return true
  return kind === 'commit' && isString(commit) && isCommitId(commit)
}

export const registerGitDiff: RegisterGitPart = (git) => {
  git.ipc.handle(gitDiffChannels.read, [isDiffRequest], (request) => readDiff(git, request))
}
