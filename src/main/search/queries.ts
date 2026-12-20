import { stat } from 'node:fs/promises'
import { maxOpenBytes } from '../../shared/editor'
import { isWindowsPath } from '../../shared/paths'
import type {
  ContentResult,
  FileHits,
  FileListResult,
  SearchFailure,
  SearchLimits,
} from '../../shared/search'
import type { Env } from '../environment/shell-env'
import { hitsOfLine, type Match } from './hits'
import { runRipgrep, type RipgrepEnd, type RipgrepRun } from './ripgrep'

/*
 * The two searches. Both see the same files: hidden ones too, but nothing that .gitignore and
 * its relatives exclude, no .git, no node_modules, and nothing behind a link, which could lead
 * out of the project.
 */

const everyRun = [
  '--no-config',
  '--no-follow',
  '--hidden',
  '--glob=!.git',
  '--glob=!node_modules',
  '--glob=!.DS_Store',
  // The editor's temporary file while it saves.
  '--glob=!.endurance-save-*',
]

export interface SearchContext {
  /** The real location of the project folder. */
  root: string
  env: Readonly<Env>
  limits: SearchLimits
  signal: AbortSignal
}

/**
 * A path as ripgrep prints it below the project folder: relative, with "/" and without "./".
 * On Windows it prints "\" (IDE-117).
 */
export function searchPath(root: string, path: string): string {
  const windows = isWindowsPath(root)
  const slashed = windows ? path.replaceAll('\\', '/') : path
  // The project is the path argument (IDE-134), so ripgrep prints every path with it in front.
  const base = `${(windows ? root.replaceAll('\\', '/') : root).replace(/\/+$/, '')}/`
  if (slashed.startsWith(base)) return slashed.slice(base.length)
  return slashed.startsWith('./') ? slashed.slice(2) : slashed
}

const run = (
  context: SearchContext,
  options: Pick<RipgrepRun, 'args' | 'separator' | 'onRecord' | 'onLongRecord'>,
): Promise<RipgrepEnd> =>
  runRipgrep({
    ...options,
    // Not the project's folder: nothing in it may be found as a program (IDE-134).
    cwd: '/',
    env: context.env,
    maxRecordBytes: context.limits.lineBytes,
    timeoutMs: context.limits.timeoutMs,
    signal: context.signal,
  })

/**
 * Why a run gave nothing to show, or null. Exit code 1 means no match; 2 also means that only
 * a part could not be read.
 */
async function failureOf(
  context: SearchContext,
  end: RipgrepEnd,
  gotOutput: boolean,
): Promise<SearchFailure | null> {
  if (end.spawnError?.code === 'ENOENT') {
    // The same code if the folder to run in is gone.
    const folder = await stat(context.root).catch(() => null)
    if (folder?.isDirectory()) return 'rg-missing'
  }
  const ran = end.code === 0 || end.code === 1 || (end.code === 2 && gotOutput)
  if (end.spawnError === null && (ran || end.timedOut)) return null
  console.error('ripgrep failed:', end.spawnError ?? end.messages)
  return 'failed'
}

export async function listProjectFiles(context: SearchContext): Promise<FileListResult> {
  const files: string[] = []
  let more = false
  const end = await run(context, {
    args: [...everyRun, '--files', '--null', '--', context.root],
    separator: 0,
    onRecord(record) {
      if (files.length === context.limits.files) {
        more = true
        return false
      }
      files.push(searchPath(context.root, record.toString('utf8')))
      return true
    },
    onLongRecord: () => {},
  })
  if (context.signal.aborted) return { status: 'cancelled' }
  // Stopped because the list is full: that run did not end by itself.
  const failure = more ? null : await failureOf(context, end, files.length > 0)
  if (failure) return { status: 'failed', reason: failure }
  return {
    status: 'done',
    files: files.sort(),
    truncated: more ? 'files' : end.timedOut ? 'time' : null,
    incomplete: end.code === 2,
  }
}

/** The parts of ripgrep's JSON messages that are read here. */
interface Message {
  type: 'begin' | 'match' | 'context' | 'end' | 'summary'
  data: {
    /** `bytes` (base64) takes the place of `text` for what is not UTF-8. */
    path?: { text?: string; bytes?: string }
    lines?: { text?: string; bytes?: string }
    line_number?: number
    submatches?: Match[]
    binary_offset?: number | null
  }
}

/** The path at the start of a report about a line that is too long to be read as a whole. */
const longMatch = /^\{"type":"match","data":\{"path":\{"text":("(?:[^"\\]|\\.)*")/

const collator = new Intl.Collator('de', { numeric: true })

/**
 * The path in a message. A name that is not UTF-8 comes as base64 `bytes`; it is shown with the
 * characters that can be, like in the list of files (IDE-149). Undefined if the message has none.
 */
function pathOf(path: Message['data']['path']): string | undefined {
  if (path?.text !== undefined) return path.text
  return path?.bytes === undefined ? undefined : Buffer.from(path.bytes, 'base64').toString('utf8')
}

/** One record of ripgrep as a message, or null if it is no JSON: that line is left out. */
function parseMessage(record: Buffer): Message | null {
  try {
    return JSON.parse(record.toString('utf8')) as Message
  } catch {
    console.error('ripgrep printed a line that is no JSON:', record.toString('utf8').slice(0, 200))
    return null
  }
}

export async function searchProjectContent(
  context: SearchContext,
  query: string,
): Promise<ContentResult> {
  const { limits } = context
  const files = new Map<string, FileHits>()
  const longLines = new Set<string>()
  let count = 0
  let more = false
  let summarized = false

  function take({ type, data }: Message): boolean {
    if (type === 'summary') summarized = true
    const printed = pathOf(data.path)
    if (printed === undefined) return true
    const path = searchPath(context.root, printed)
    // Matches before the first zero byte of a binary file, which the editor cannot open.
    if (type === 'end' && typeof data.binary_offset === 'number') {
      count -= files.get(path)?.hits.length ?? 0
      files.delete(path)
    }
    if (type !== 'match' || !data.lines) return true

    const line =
      data.lines.text === undefined
        ? Buffer.from(data.lines.bytes ?? '', 'base64')
        : Buffer.from(data.lines.text, 'utf8')
    const file = files.get(path) ?? { path, hits: [], truncated: false }
    for (const hit of hitsOfLine(line, data.line_number ?? 1, data.submatches ?? [])) {
      if (file.hits.length === limits.hitsPerFile) {
        file.truncated = true
        return true
      }
      if (count === limits.hits) {
        more = true
        return false
      }
      file.hits.push(hit)
      files.set(path, file)
      count++
    }
    return true
  }

  const end = await run(context, {
    args: [
      ...everyRun,
      '--json',
      '--fixed-strings',
      '--smart-case',
      // One more than shown, to know that there are more.
      `--max-count=${limits.hitsPerFile + 1}`,
      // What the editor would refuse to open.
      `--max-filesize=${maxOpenBytes}`,
      '--',
      query,
      context.root,
    ],
    separator: 0x0a,
    onRecord(record) {
      const message = parseMessage(record)
      return message === null ? true : take(message)
    },
    onLongRecord(beginning) {
      const path = longMatch.exec(beginning.toString('utf8'))?.[1]
      if (path === undefined) return
      try {
        longLines.add(searchPath(context.root, JSON.parse(path) as string))
      } catch {
        // A path that is cut in the middle: the line is not named.
      }
    },
  })
  if (context.signal.aborted) return { status: 'cancelled' }
  // The summary comes last: with it, an exit code 2 only means that a part was unreadable.
  const failure = more ? null : await failureOf(context, end, summarized)
  if (failure) return { status: 'failed', reason: failure }
  return {
    status: 'done',
    files: [...files.values()].sort((a, b) => collator.compare(a.path, b.path)),
    truncated: more ? 'hits' : end.timedOut ? 'time' : null,
    longLines: [...longLines].sort(collator.compare),
    incomplete: end.code === 2,
  }
}
