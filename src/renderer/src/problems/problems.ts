/** The problems that language servers report, as the problem list and the status bar show them. */
import { relativePath as below } from '../../../shared/paths'
import { t } from '../i18n'

export type Severity = 'error' | 'warning' | 'info'

/** One diagnostic of a server. */
export interface Problem {
  severity: Severity
  message: string
  /** Of the start, both counted from 1 like the editor does. */
  line: number
  column: number
  /** Of what the diagnostic covers on its first line, to select it when jumping there. */
  length: number
  source: string | null
  code: string | null
}

/** What one server last reported for one file. */
export interface FileReport {
  /** Absolute path. */
  path: string
  /**
   * False for a report that is kept after the server let go of the file (it answers the close
   * of a document with an empty list): the last thing it said while the file was open.
   */
  live: boolean
  problems: Problem[]
}

export type ProblemFilter = 'all' | 'errors'

export interface Counts {
  errors: number
  warnings: number
  infos: number
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** LSP severities 1 to 3. Hints (4) are for the editor, not for a list of problems. */
const severities: Readonly<Record<number, Severity | undefined>> = {
  1: 'error',
  2: 'warning',
  3: 'info',
}

/** The LSP allows a code as number, string or (newer servers) an object with a `value`. */
function codeOf(raw: unknown): string | null {
  if (typeof raw === 'string' || isNumber(raw)) return String(raw)
  if (isObject(raw) && (typeof raw.value === 'string' || isNumber(raw.value))) return String(raw.value)
  return null
}

function parsePosition(raw: unknown): { line: number; character: number } | null {
  if (!isObject(raw) || !isNumber(raw.line) || !isNumber(raw.character)) return null
  return { line: raw.line, character: raw.character }
}

function parseOne(raw: unknown): Problem | null {
  if (!isObject(raw) || typeof raw.message !== 'string' || !isObject(raw.range)) return null
  const start = parsePosition(raw.range.start)
  const end = parsePosition(raw.range.end)
  if (!start || !end) return null
  // A diagnostic that says nothing about its severity is an error, as the editor's client takes it.
  const severity = raw.severity === undefined ? 'error' : isNumber(raw.severity) ? severities[raw.severity] : undefined
  if (severity === undefined) return null
  return {
    severity,
    message: raw.message,
    line: start.line + 1,
    column: start.character + 1,
    length: end.line === start.line ? Math.max(end.character - start.character, 0) : 0,
    source: typeof raw.source === 'string' ? raw.source : null,
    code: codeOf(raw.code),
  }
}

/** The problems in the `diagnostics` of a `publishDiagnostics`; what is malformed is left out. */
export function parseDiagnostics(raw: unknown): Problem[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item): Problem[] => {
    const parsed = parseOne(item)
    return parsed ? [parsed] : []
  })
}

/** The path of a `file:` URI, however the server spelled it; null for any other URI. */
export { pathOfFileUri as pathOfUri } from '../../../shared/paths'

const byPlace = (a: Problem, b: Problem): number =>
  a.line - b.line || a.column - b.column || a.message.localeCompare(b.message)

/**
 * One report per file out of the reports of all servers, ordered by path and by place in the
 * file. A file is live if any of its reports is. Files without a problem are left out.
 */
export function mergeReports(reports: Iterable<FileReport>): FileReport[] {
  const byPath = new Map<string, FileReport>()
  for (const { path, live, problems } of reports) {
    if (problems.length === 0) continue
    const known = byPath.get(path)
    if (known) {
      known.live ||= live
      known.problems.push(...problems)
    } else {
      byPath.set(path, { path, live, problems: [...problems] })
    }
  }
  return [...byPath.values()]
    .map((file) => ({ ...file, problems: file.problems.sort(byPlace) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export function countProblems(files: readonly FileReport[]): Counts {
  const counts: Counts = { errors: 0, warnings: 0, infos: 0 }
  for (const { problems } of files) {
    for (const { severity } of problems) {
      if (severity === 'error') counts.errors++
      else if (severity === 'warning') counts.warnings++
      else counts.infos++
    }
  }
  return counts
}

/** The files with the problems that the filter lets through; a file without any is left out. */
export function applyFilter(files: readonly FileReport[], filter: ProblemFilter): FileReport[] {
  if (filter === 'all') return [...files]
  return files.flatMap((file): FileReport[] => {
    const problems = file.problems.filter(({ severity }) => severity === 'error')
    return problems.length > 0 ? [{ ...file, problems }] : []
  })
}

/** Errors and warnings for the status bar. */
export function statusText({ errors, warnings }: Counts): string {
  const parts: string[] = []
  if (errors > 0) parts.push(t('problems.count.errors', { count: errors }))
  if (warnings > 0) parts.push(t('problems.count.warnings', { count: warnings }))
  return parts.length > 0 ? parts.join(' · ') : t('problems.none')
}

/** The line above the list; empty if there is nothing to sum up. */
export function summaryText({ errors, warnings, infos }: Counts, files: number): string {
  const parts: string[] = []
  if (errors > 0) parts.push(t('problems.count.errors', { count: errors }))
  if (warnings > 0) parts.push(t('problems.count.warnings', { count: warnings }))
  if (infos > 0) parts.push(t('problems.count.infos', { count: infos }))
  return parts.length > 0
    ? t('problems.summary', {
        counts: parts.join(', '),
        files: t('problems.count.files', { count: files }),
      })
    : ''
}

/** The path below the project's folder, with "/"; a path outside of it stays as it is. */
export const relativePath = (root: string, path: string): string => below(root, path) ?? path

/**
 * A key for each problem of one file, from what the problem says and not from its place in the
 * list: a row keeps its key when a problem is added before it, so the keyboard focus stays on it
 * (IDE-153). Problems that say the same get a number.
 */
export function rowKeys(problems: readonly Problem[]): string[] {
  const seen = new Map<string, number>()
  return problems.map((problem) => {
    const base = `${problem.line}:${problem.column}:${problem.source ?? ''}:${problem.code ?? ''}:${problem.message}`
    const nth = seen.get(base) ?? 0
    seen.set(base, nth + 1)
    return `${base}#${nth}`
  })
}
