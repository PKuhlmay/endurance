/** Reads `git status --porcelain=v2 --branch -z`. Nothing here runs anything. */
import type { GitHead, GitUpstream } from '../../shared/git'

export type EntryType = 'ordinary' | 'renamed' | 'unmerged' | 'untracked'

/** One record of git. Paths are relative to the top of the working tree. */
export interface StatusRecord {
  type: EntryType
  /** The state in the index and in the working tree, "." for unchanged. "??" if untracked. */
  xy: string
  /** Whether this is a submodule. */
  submodule: boolean
  path: string
  /** Of a rename or a copy: where the content came from. */
  originalPath: string | null
}

export interface ParsedStatus {
  head: GitHead
  upstream: GitUpstream | null
  records: StatusRecord[]
}

/** How many fields come before the path, which may contain spaces. */
const fieldsBeforePath = { '1': 8, '2': 9, u: 10 } as const

const types = { '1': 'ordinary', '2': 'renamed', u: 'unmerged' } as const

function afterFields(line: string, count: number): string {
  let from = 0
  for (let field = 0; field < count; field++) from = line.indexOf(' ', from) + 1
  return line.slice(from)
}

function readHeader(line: string, result: ParsedStatus): void {
  const [, name = '', value = ''] = /^# branch\.(\S+) (.*)$/s.exec(line) ?? []
  if (name === 'oid') result.head.commit = value === '(initial)' ? null : value
  else if (name === 'head') result.head.branch = value === '(detached)' ? null : value
  else if (name === 'upstream') result.upstream = { name: value, ahead: null, behind: null }
  else if (name === 'ab' && result.upstream) {
    const [, ahead, behind] = /^\+(\d+) -(\d+)$/.exec(value) ?? []
    if (ahead === undefined || behind === undefined) return
    result.upstream.ahead = Number(ahead)
    result.upstream.behind = Number(behind)
  }
}

/**
 * Reads `git ls-files --others --ignored --exclude-standard --directory -z`: the ignored paths,
 * relative to the top of the working tree. A folder that is ignored as a whole ends in "/",
 * which is dropped here; its entry stands for everything below it, so git's own entries below
 * it (it sorts them right after the folder) are dropped too.
 */
export function parseIgnored(output: string): string[] {
  const paths: string[] = []
  let folder: string | null = null
  for (const path of output.split('\0')) {
    if (path === '' || (folder !== null && path.startsWith(folder))) continue
    folder = path.endsWith('/') ? path : null
    paths.push(folder === null ? path : path.slice(0, -1))
  }
  return paths
}

export function parseStatus(output: string): ParsedStatus {
  const result: ParsedStatus = {
    head: { branch: null, commit: null },
    upstream: null,
    records: [],
  }
  // With -z, every record ends with a NUL, and paths are not quoted.
  const lines = output.split('\0')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const mark = line.slice(0, 1)
    if (mark === '#') {
      readHeader(line, result)
    } else if (mark === '?') {
      const path = line.slice(2)
      result.records.push({
        type: 'untracked',
        xy: '??',
        submodule: false,
        path,
        originalPath: null,
      })
    } else if (mark === '1' || mark === '2' || mark === 'u') {
      result.records.push({
        type: types[mark],
        xy: line.slice(2, 4),
        submodule: line[5] === 'S',
        path: afterFields(line, fieldsBeforePath[mark]),
        // The old path of a rename is a record of its own.
        originalPath: mark === '2' ? (lines[++index] ?? '') : null,
      })
    }
  }
  return result
}
