/**
 * IDE-37, the history: a page of the commits of the current branch, and the files of one
 * commit. It only looks. Nothing here reads more of the history than was asked for, so it stays
 * fast in a repository with hundreds of thousands of commits; the one exception is the set of
 * unpushed commits, which is as large as that set is.
 */
import {
  gitLogChannels,
  isCommitRequest,
  isLogRequest,
  maxCommitFiles,
  maxMessageLength,
  type CommitDetail,
  type CommitFile,
  type CommitRequest,
  type CommitResult,
  type LogCommit,
  type LogPage,
  type LogRequest,
  type LogResult,
  type LogUpstream,
} from '../../shared/git-log'
import { message as ownText } from '../../shared/i18n'
import type { GitContext, RegisterGitPart } from './context'
import { cut } from './cut-text'
import { parseRefs } from './log-refs'
import { projectPath, readGit, remembered, type Repository } from './repository'
import { DetailError, errorDetail, readerDetail } from './run'

/** A subject or a name longer than this is cut off. */
const maxSubjectLength = 500
const maxNameLength = 200
/** The unpushed commits are listed as ids; beyond this many bytes they are not marked. */
const maxUnpushedBytes = 8 * 1024 * 1024
const maxFilesBytes = 32 * 1024 * 1024

/** The detail is what the user gets to read. */
class Failed extends DetailError {}


/**
 * The full id of the commit that `spec` names, or null if there is none. Asked of the process
 * that stays alive for the repository (IDE-180), without the content.
 */
async function revParse(repository: Repository, spec: string): Promise<string | null> {
  try {
    const found = await repository.objects.read(`${spec}^{commit}`, 0)
    return found?.type === 'commit' ? found.oid : null
  } catch (error) {
    throw new Failed(readerDetail(error))
  }
}

/**
 * The commit that an id from the UI stands for: git must know a commit that starts with these
 * digits. A branch or tag that is named like digits is not a commit of that id.
 */
async function resolveCommit(repository: Repository, id: string): Promise<string | null> {
  const commit = await revParse(repository, id)
  return commit?.startsWith(id.toLowerCase()) ? commit : null
}

/** The branch HEAD is on, or null while it is detached. */
async function currentBranch(repository: Repository): Promise<string | null> {
  // The full ref: `--short` prints "heads/main" if a tag is named "main" too.
  const result = await readGit(repository, ['symbolic-ref', '--quiet', 'HEAD'])
  if (result.code === 0) return result.stdout.replace(/\n$/, '').replace(/^refs\/heads\//, '')
  // 1: not a symbolic ref, which is what a detached HEAD is.
  if (result.code === 1) return null
  throw new Failed(errorDetail(result))
}

/** What the branch's upstream is, and the commit it is at. */
async function upstreamOf(
  repository: Repository,
  branch: string | null,
): Promise<{ upstream: LogUpstream; commit: string | null }> {
  const none = { upstream: { kind: 'none' } as const, commit: null }
  if (branch === null) return none
  const result = await readGit(repository, [
    'for-each-ref',
    '--count=1',
    '--format=%(upstream)%09%(upstream:short)',
    `refs/heads/${branch}`,
  ])
  if (result.code !== 0) throw new Failed(errorDetail(result))
  const [ref = '', name = ''] = result.stdout.replace(/\n$/, '').split('\t')
  if (ref === '') return none
  const commit = await revParse(repository, ref)
  return commit === null
    ? { upstream: { kind: 'gone', name }, commit: null }
    : { upstream: { kind: 'tracking', name }, commit }
}

/**
 * The ids of what is reachable from `head` but not from the upstream: what git itself calls
 * ahead. Null if there are too many to list.
 */
async function unpushedIds(
  repository: Repository,
  head: string,
  upstream: string,
): Promise<Set<string> | null> {
  const result = await readGit(repository, ['rev-list', head, `^${upstream}`, '--'], {
    maxOutputBytes: maxUnpushedBytes,
  })
  if (result.failure === 'too-large' || result.failure === 'timeout') return null
  if (result.code !== 0) throw new Failed(errorDetail(result))
  return new Set(result.stdout.split('\n').filter((line) => line !== ''))
}

/**
 * The same for every page of the history: it depends on two ids and nothing else, so it is
 * worked out once for them (IDE-180). One that could not be listed is tried again.
 */
async function unpushedOf(
  repository: Repository,
  head: string,
  upstream: string,
): Promise<Set<string> | null> {
  const key = `unpushed:${head}:${upstream}`
  const ids = await remembered(repository, key, () => unpushedIds(repository, head, upstream))
  if (ids === null) repository.memo.delete(key)
  return ids
}

/**
 * Per commit: its id, the time of the author and the ids of the parents on the first line, the
 * refs at it on the second (with `--decorate=full`, see `parseRefs`), the author's name on the
 * third and the subject on the fourth. Git puts a line break nowhere in these, so there is no
 * separator that a name or a subject could contain; `-z` ends each commit.
 */
const logFormat = '--format=%H %at %P%n%D%n%an%n%s'

function parseCommits(output: string): LogCommit[] {
  const commits: LogCommit[] = []
  for (const record of output.split('\0')) {
    if (record === '') continue
    const [first = '', decoration = '', author = '', ...rest] = record.split('\n')
    const [id = '', time = '0', ...rawParents] = first.split(' ')
    const parentIds = rawParents.filter((parent) => parent !== '')
    commits.push({
      id,
      parents: parentIds.length,
      parentIds,
      subject: cut(rest.join('\n'), maxSubjectLength),
      author: cut(author, maxNameLength),
      time: Number(time),
      unpushed: false,
      refs: parseRefs(decoration),
    })
  }
  return commits
}

async function readPage(git: GitContext, request: LogRequest): Promise<LogResult> {
  const found = await git.status.lookup(request.projectId)
  if (found.kind === 'no-repository' || found.kind === 'git-missing') return { kind: found.kind }
  if (found.kind === 'error') return { kind: 'failed', detail: found.detail }
  const { repository } = found
  try {
    const branch = await currentBranch(repository)
    const head =
      request.head === null
        ? await revParse(repository, 'HEAD')
        : await resolveCommit(repository, request.head)
    if (head === null) {
      // A branch without a commit: HEAD cannot be resolved. A commit that was named is gone.
      if (request.head === null && branch !== null) return { kind: 'empty', branch }
      throw new Failed(ownText('git.main.commitGone'))
    }
    const { upstream, commit: upstreamCommit } = await upstreamOf(repository, branch)

    const [page, unpushed] = await Promise.all([
      readGit(repository, [
        'log',
        '--no-show-signature',
        '--encoding=UTF-8',
        '-z',
        // Full ref names, so that a branch "origin/main" differs from a remote branch.
        '--decorate=full',
        logFormat,
        `--skip=${request.skip}`,
        // One more than asked for tells whether there is more.
        `--max-count=${request.count + 1}`,
        head,
        '--',
      ]),
      upstreamCommit === null ? null : unpushedOf(repository, head, upstreamCommit),
    ])
    if (page.code !== 0) throw new Failed(errorDetail(page))
    const all = parseCommits(page.stdout)
    const commits = all.slice(0, request.count)
    for (const commit of commits) commit.unpushed = unpushed?.has(commit.id) ?? false
    const result: LogPage = {
      kind: 'commits',
      head,
      branch,
      upstream,
      marked: unpushed !== null,
      ahead: unpushed?.size ?? null,
      commits,
      hasMore: all.length > request.count,
    }
    return result
  } catch (error) {
    if (error instanceof Failed) return { kind: 'failed', detail: error.detail }
    throw error
  }
}

const statusKinds: Record<string, CommitFile['kind']> = {
  A: 'added',
  D: 'deleted',
  M: 'modified',
  T: 'modified',
  // A copy only counts for its new name.
  C: 'added',
  R: 'renamed',
}

/** Reads `diff-tree -z --name-status`, and keeps what lies below the project's folder. */
function parseFiles(
  repository: Repository,
  output: string,
): { files: CommitFile[]; total: number; outside: number } {
  const tokens = output.split('\0')
  const files: CommitFile[] = []
  let total = 0
  let outside = 0
  for (let index = 0; index < tokens.length - 1; ) {
    const letter = (tokens[index] ?? '').slice(0, 1)
    const two = letter === 'R' || letter === 'C'
    const first = projectPath(repository, tokens[index + 1] ?? '')
    const second = two ? projectPath(repository, tokens[index + 2] ?? '') : null
    index += two ? 3 : 2
    total++
    const kind = statusKinds[letter]
    let file: CommitFile | null = null
    if (kind === undefined) file = null
    else if (!two) file = first === null ? null : { path: first, originalPath: null, kind }
    else if (letter === 'C') file = second === null ? null : { path: second, originalPath: null, kind }
    // A rename across the border of the project is a new file on one side, a deleted one on the
    // other, as in the status.
    else if (first !== null && second !== null) file = { path: second, originalPath: first, kind }
    else if (second !== null) file = { path: second, originalPath: null, kind: 'added' }
    else if (first !== null) file = { path: first, originalPath: null, kind: 'deleted' }
    if (file === null) outside++
    else if (files.length < maxCommitFiles) files.push(file)
  }
  return { files, total, outside }
}

type CommitInfo = Pick<CommitDetail, 'parents' | 'author' | 'time' | 'message'>

/**
 * What `commitInfoFormat` prints: the author's name and time on the first two lines, then the
 * message as it is. Git puts no line break in the first two.
 */
const commitInfoFormat = '--format=%an%n%at%n%B'

/** The `parent` lines of a commit as stored: `log` leaves out the parents that a shallow clone cuts off. */
function storedParents(stored: string): string[] {
  const split = stored.indexOf('\n\n')
  const header = split < 0 ? stored : stored.slice(0, split)
  return header
    .split('\n')
    .filter((line) => line.startsWith('parent '))
    .map((line) => line.slice('parent '.length))
}

function parseInfo(output: string, parents: string[]): CommitInfo {
  const [name = '', seconds = '0', ...rest] = output.split('\n')
  const message = rest.join('\n').replace(/\n+$/, '')
  return {
    parents,
    author: cut(name, maxNameLength),
    time: Number(seconds),
    message: cut(message, maxMessageLength),
  }
}

async function readCommit(git: GitContext, request: CommitRequest): Promise<CommitResult> {
  const found = await git.status.lookup(request.projectId)
  if (found.kind !== 'repository') {
    const detail =
      found.kind === 'error'
        ? found.detail
        : found.kind === 'git-missing'
          ? ownText('git.status.gitMissing')
          : ownText('git.status.noRepository')
    return { kind: 'failed', detail }
  }
  const { repository } = found
  try {
    const id = await resolveCommit(repository, request.commit)
    if (id === null) return { kind: 'missing' }
    // The parents as the commit stores them, not as `log` sees them: no signature is checked.
    let raw: string
    try {
      const object = await repository.objects.read(id)
      if (object?.type !== 'commit' || object.content === null) {
        throw new Failed(ownText('git.main.objectMissing'))
      }
      raw = object.content.toString('utf8')
    } catch (error) {
      throw error instanceof Failed ? error : new Failed(readerDetail(error))
    }
    // The rest in UTF-8 whatever the commit was stored in (its "encoding" header).
    const stored = await readGit(repository, [
      'log',
      '-1',
      '--no-show-signature',
      '--encoding=UTF-8',
      commitInfoFormat,
      id,
      '--',
    ])
    if (stored.code !== 0) throw new Failed(errorDetail(stored))
    const info = parseInfo(stored.stdout, storedParents(raw))
    const [parent] = info.parents
    const detail: CommitDetail = {
      kind: 'commit',
      id,
      ...info,
      files: [],
      total: 0,
      outside: 0,
      parentMissing: false,
    }
    if (parent !== undefined) {
      if ((await revParse(repository, parent)) === null) return { ...detail, parentMissing: true }
    }
    // Only names and kinds are asked for, and neither a diff program nor a text conversion can
    // take part. A merge is compared with its first parent, as in the comparison.
    const tree = await readGit(
      repository,
      [
        'diff-tree',
        '-r',
        '-z',
        '--name-status',
        '--find-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--no-commit-id',
        ...(parent === undefined ? ['--root', id] : [parent, id]),
        '--',
      ],
      { maxOutputBytes: maxFilesBytes },
    )
    if (tree.failure === 'too-large') {
      throw new Failed(ownText('git.main.commitTooBig'))
    }
    if (tree.code !== 0) throw new Failed(errorDetail(tree))
    return { ...detail, ...parseFiles(repository, tree.stdout) }
  } catch (error) {
    if (error instanceof Failed) return { kind: 'failed', detail: error.detail }
    throw error
  }
}

export const registerGitLog: RegisterGitPart = (git) => {
  git.ipc.handle(gitLogChannels.read, [isLogRequest], (request) => readPage(git, request))
  git.ipc.handle(gitLogChannels.commit, [isCommitRequest], (request) => readCommit(git, request))
}
