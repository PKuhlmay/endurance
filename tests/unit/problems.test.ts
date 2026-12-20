// The pure parts of the problem list: reading diagnostics, merging, counting and wording.
import { describe, expect, it } from 'vitest'
import {
  applyFilter,
  countProblems,
  mergeReports,
  parseDiagnostics,
  pathOfUri,
  relativePath,
  rowKeys,
  statusText,
  summaryText,
  type FileReport,
  type Problem,
} from '../../src/renderer/src/problems/problems'

const range = (line: number, from: number, to: number, endLine = line) => ({
  start: { line, character: from },
  end: { line: endLine, character: to },
})

const problem = (overrides: Partial<Problem> = {}): Problem => ({
  severity: 'error',
  message: 'm',
  line: 1,
  column: 1,
  length: 0,
  source: null,
  code: null,
  ...overrides,
})

const report = (path: string, problems: Problem[], live = true): FileReport => ({
  path,
  live,
  problems,
})

describe('parseDiagnostics', () => {
  it('reads severity, place, source and code, with positions counted from 1', () => {
    const raw = [
      { range: range(2, 4, 9), severity: 1, message: 'bad', source: 'ts', code: 2322 },
      { range: range(0, 0, 3), severity: 2, message: 'careful', source: 'vue', code: 'x-1' },
      { range: range(5, 1, 2), severity: 3, message: 'fyi', code: { value: 'rule', target: 'u' } },
    ]

    expect(parseDiagnostics(raw)).toEqual([
      { severity: 'error', message: 'bad', line: 3, column: 5, length: 5, source: 'ts', code: '2322' },
      { severity: 'warning', message: 'careful', line: 1, column: 1, length: 3, source: 'vue', code: 'x-1' },
      { severity: 'info', message: 'fyi', line: 6, column: 2, length: 1, source: null, code: 'rule' },
    ])
  })

  it('takes a diagnostic without a severity for an error, and leaves hints out', () => {
    const raw = [
      { range: range(0, 0, 1), message: 'no severity' },
      { range: range(1, 0, 1), severity: 4, message: 'unused', code: 6133 },
    ]

    expect(parseDiagnostics(raw).map(({ severity, message }) => [severity, message])).toEqual([
      ['error', 'no severity'],
    ])
  })

  it('selects nothing for a diagnostic that spans lines', () => {
    expect(parseDiagnostics([{ range: range(0, 2, 1, 3), severity: 1, message: 'm' }])).toMatchObject(
      [{ line: 1, column: 3, length: 0 }],
    )
  })

  it('skips what is not a diagnostic', () => {
    const raw = [
      null,
      'text',
      { severity: 1, message: 'no range' },
      { range: range(0, 0, 1), severity: 1 },
      { range: { start: { line: 'x', character: 0 }, end: { line: 0, character: 1 } }, message: 'm' },
      { range: range(0, 0, 1), severity: 1, message: 'fine' },
    ]

    expect(parseDiagnostics(raw).map(({ message }) => message)).toEqual(['fine'])
    expect(parseDiagnostics(undefined)).toEqual([])
    expect(parseDiagnostics({ length: 1 })).toEqual([])
  })
})

describe('pathOfUri', () => {
  it('reads the path under any spelling a server may use', () => {
    expect(pathOfUri('file:///p/my%20app%20%401/%C3%BC+%5Bx%5D/a.ts')).toBe('/p/my app @1/ü+[x]/a.ts')
    expect(pathOfUri('file:///p/my%20app%20@1/ü+[x]/a.ts')).toBe('/p/my app @1/ü+[x]/a.ts')
  })

  it('has no path for what is not a file or cannot be read', () => {
    expect(pathOfUri('untitled:Untitled-1')).toBeNull()
    expect(pathOfUri('file:///p/100%.ts')).toBeNull()
    expect(pathOfUri('not a uri')).toBeNull()
  })
})

describe('mergeReports', () => {
  it('puts what several servers said about one file together, ordered by place', () => {
    const merged = mergeReports([
      report('/p/b.vue', [problem({ line: 4, message: 'ts' })]),
      report('/p/a.ts', [problem({ line: 9 }), problem({ line: 2, column: 7 }), problem({ line: 2, column: 3 })]),
      report('/p/b.vue', [problem({ line: 1, message: 'scss' })], false),
    ])

    expect(merged.map(({ path }) => path)).toEqual(['/p/a.ts', '/p/b.vue'])
    expect(merged[0]?.problems.map(({ line, column }) => [line, column])).toEqual([
      [2, 3],
      [2, 7],
      [9, 1],
    ])
    expect(merged[1]?.problems.map(({ message }) => message)).toEqual(['scss', 'ts'])
  })

  it('leaves out files without a problem, and calls a file live if one report of it is', () => {
    const merged = mergeReports([
      report('/p/a.ts', []),
      report('/p/b.ts', [problem()], false),
      report('/p/b.ts', [problem()], true),
      report('/p/c.ts', [problem()], false),
    ])

    expect(merged.map(({ path, live }) => [path, live])).toEqual([
      ['/p/b.ts', true],
      ['/p/c.ts', false],
    ])
  })
})

describe('counting and filtering', () => {
  const files = [
    report('/p/a.ts', [problem(), problem({ severity: 'warning' }), problem({ severity: 'info' })]),
    report('/p/b.ts', [problem({ severity: 'warning' })]),
    report('/p/c.ts', [problem({ severity: 'error' }), problem({ severity: 'error' })]),
  ]

  it('counts each severity over all files', () => {
    expect(countProblems(files)).toEqual({ errors: 3, warnings: 2, infos: 1 })
    expect(countProblems([])).toEqual({ errors: 0, warnings: 0, infos: 0 })
  })

  it('keeps only errors, and only the files that have one', () => {
    const errors = applyFilter(files, 'errors')

    expect(errors.map(({ path, problems }) => [path, problems.length])).toEqual([
      ['/p/a.ts', 1],
      ['/p/c.ts', 2],
    ])
    expect(applyFilter(files, 'all')).toEqual(files)
  })
})

describe('wording', () => {
  it('says errors and warnings in the status bar, in the singular too', () => {
    expect(statusText({ errors: 2, warnings: 5, infos: 9 })).toBe('2 Fehler · 5 Warnungen')
    expect(statusText({ errors: 1, warnings: 0, infos: 0 })).toBe('1 Fehler')
    expect(statusText({ errors: 0, warnings: 1, infos: 0 })).toBe('1 Warnung')
    expect(statusText({ errors: 0, warnings: 0, infos: 4 })).toBe('Keine Fehler')
    expect(statusText({ errors: 0, warnings: 0, infos: 0 })).toBe('Keine Fehler')
  })

  it('sums up the list, with the files', () => {
    expect(summaryText({ errors: 2, warnings: 1, infos: 3 }, 2)).toBe(
      '2 Fehler, 1 Warnung, 3 Hinweise in 2 Dateien',
    )
    expect(summaryText({ errors: 1, warnings: 0, infos: 1 }, 1)).toBe('1 Fehler, 1 Hinweis in 1 Datei')
    expect(summaryText({ errors: 0, warnings: 0, infos: 0 }, 0)).toBe('')
  })

  it('names a file by its place in the project', () => {
    expect(relativePath('/p/app', '/p/app/src/a.ts')).toBe('src/a.ts')
    expect(relativePath('/p/app/', '/p/app/a.ts')).toBe('a.ts')
  })
})

describe('the keys of the rows (IDE-153)', () => {
  const later = problem({ line: 9, message: 'later' })
  const same = problem({ line: 3, message: 'twice' })

  it('keep a row on its key when a problem is added before it', () => {
    const before = rowKeys([later])
    const after = rowKeys([problem({ line: 2, message: 'new' }), later])
    expect(after[1]).toBe(before[0])
  })

  it('tell problems that say the same apart', () => {
    const [first, second] = rowKeys([same, same])
    expect(first).not.toBe(second)
  })
})
