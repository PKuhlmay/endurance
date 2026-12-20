/**
 * IDE-84, the blame column of the editor: who changed each line of a file last. `git blame
 * --porcelain --contents -` takes the text of the editor from standard input, so lines that were
 * changed since the last commit, saved or not, come back as "not committed".
 */
import { lstat } from 'node:fs/promises'
import type { FileText } from '../../shared/editor'
import { maxOpenBytes } from '../../shared/editor'
import { gitBlameChannels, type GitBlame } from '../../shared/git-blame'
import { encodeText } from '../editor/codec'
import { parsePorcelain } from './blame-parse'
import type { GitContext, RegisterGitPart } from './context'
import { readGit, repositoryPath } from './repository'

const isString = (value: unknown): value is string => typeof value === 'string'

const isFileText = (value: unknown): value is FileText =>
  typeof value === 'object' &&
  value !== null &&
  isString((value as Record<string, unknown>).text) &&
  typeof (value as Record<string, unknown>).bom === 'boolean' &&
  ['lf', 'crlf', 'cr', 'mixed'].includes((value as Record<string, unknown>).eol as string)

/**
 * `blame` has no `--no-textconv`, and compares text that differs with the converter of
 * `.gitattributes` if the config names one. Every driver that is set up gets `cat` for this
 * look, which converts nothing (an empty command makes blame fail), so that opening a folder
 * cannot run a program of its choice.
 * Takes the output of `git config -z --name-only --get-regexp ^diff\..*\.textconv$`.
 */
export function textconvOverrides(output: string): [string, string][] {
  return output
    .split('\0')
    .filter((key) => /^diff\..+\.textconv$/i.test(key))
    .map((key): [string, string] => [key, 'cat'])
}

export async function readBlame(
  git: GitContext,
  projectId: string,
  path: string,
  content: FileText,
): Promise<GitBlame | null> {
  // git splits lines at "\n" only: a file that has "\r" alone would have fewer lines than the
  // editor shows, also one that has line breaks of both kinds.
  if (content.eol === 'cr' || (content.eol === 'mixed' && /\r(?!\n)/.test(content.text))) return null
  const bytes = encodeText(content)
  if (bytes === null || bytes.length > maxOpenBytes) return null
  // The path comes from the UI: it has to be inside the project, and the file is not a link.
  let location: string
  try {
    location = await git.projects.resolveEntry(projectId, path)
  } catch {
    return null
  }
  const found = await git.status.lookup(projectId)
  if (found.kind !== 'repository') return null
  const { repository } = found
  const inRepository = repositoryPath(repository, path)
  if (inRepository === null) return null
  try {
    if ((await lstat(location)).isSymbolicLink()) return null
  } catch {
    // A file that is gone can still be asked about, it is in the last commit.
  }

  const drivers = await readGit(repository, [
    'config',
    '-z',
    '--name-only',
    '--get-regexp',
    '^diff\\..*\\.textconv$',
  ])
  // 1: no driver is set up. Any other answer is no list, and blame without it could run one.
  if (drivers.code !== 0 && drivers.code !== 1) return null
  const result = await readGit(
    repository,
    ['blame', '--porcelain', '--encoding=UTF-8', '--contents', '-', '--', inRepository],
    {
      input: bytes.toString('utf8'),
      maxOutputBytes: 8 * maxOpenBytes,
      config: textconvOverrides(drivers.stdout),
    },
  )
  return result.code === 0 ? parsePorcelain(result.stdout) : null
}

export const registerGitBlame: RegisterGitPart = (git) => {
  git.ipc.handle(
    gitBlameChannels.read,
    [isString, isString, isFileText],
    (projectId, path, content) => readBlame(git, projectId, path, content),
  )
}
