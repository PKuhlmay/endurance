import { describe, expect, it } from 'vitest'
import {
  commitLabel,
  commitWhen,
  headerText,
  noteText,
  refText,
  refWord,
  refsHint,
  relativeTimeText,
  splitRefs,
  timeText,
  type LogInfo,
} from '../../src/renderer/src/git/log-text'
import type { LogCommit, LogRef } from '../../src/shared/git-log'

const id = 'a3f9c21'.padEnd(40, '0')

const info = (extra: Partial<LogInfo> = {}): LogInfo => ({
  head: id,
  branch: 'main',
  upstream: { kind: 'tracking', name: 'origin/main' },
  marked: true,
  ahead: 2,
  ...extra,
})

const commit = (extra: Partial<LogCommit> = {}): LogCommit => ({
  id,
  parents: 1,
  parentIds: [],
  subject: 'Add chart',
  author: 'Test',
  time: 1,
  unpushed: true,
  refs: [],
  ...extra,
})

const tag: LogRef = { kind: 'tag', name: 'v1.0.0', head: false }
const main: LogRef = { kind: 'branch', name: 'main', head: true }
const feature: LogRef = { kind: 'branch', name: 'feature/x', head: false }
const origin: LogRef = { kind: 'remote', name: 'origin/main', head: false }
const detached: LogRef = { kind: 'detached', name: 'HEAD', head: true }

describe('how the history is written', () => {
  it('says how far ahead the branch is, as the design does', () => {
    expect(headerText(info())).toBe('main · 2 voraus')
    expect(headerText(info({ ahead: 0 }))).toBe('main · nichts voraus')
  })

  it('says what it does not know instead of guessing', () => {
    expect(headerText(info({ upstream: { kind: 'none' }, marked: false, ahead: null }))).toBe(
      'main · ohne Gegenstück',
    )
    expect(
      headerText(info({ upstream: { kind: 'gone', name: 'origin/main' }, marked: false })),
    ).toBe('main · origin/main fehlt')
    expect(headerText(info({ branch: null, upstream: { kind: 'none' }, marked: false }))).toBe(
      'Kein Zweig · a3f9c21',
    )
    // Too many unpushed commits to count: no number, but the branch.
    expect(headerText(info({ marked: false, ahead: null }))).toBe('main')
  })

  it('explains the dots, or why there are none', () => {
    expect(noteText(info())).toBe('Gefüllte Punkte sind noch nicht gepusht.')
    expect(noteText(info({ marked: false, ahead: null }))).toContain('nicht einzeln markiert')
    expect(noteText(info({ upstream: { kind: 'none' }, marked: false }))).toMatch(
      /kein Gegenstück.*nicht sagen/,
    )
    expect(noteText(info({ branch: null, upstream: { kind: 'none' }, marked: false }))).toMatch(
      /Kein Zweig.*nicht sagen/,
    )
  })

  it('gives each commit a name that tells whether it is pushed', () => {
    expect(commitLabel(commit(), info())).toBe('Add chart, a3f9c21, noch nicht gepusht')
    expect(commitLabel(commit({ unpushed: false, parents: 2 }), info())).toBe(
      'Add chart, a3f9c21, Merge-Commit, gepusht',
    )
    expect(commitLabel(commit({ subject: '' }), info({ marked: false }))).toBe(
      '(ohne Beschreibung), a3f9c21',
    )
  })
})

describe('who and when of a commit, for the screen reader (IDE-176)', () => {
  it('names the author and the time, which only the tooltip had', () => {
    expect(commitWhen(commit({ author: 'Ada', time: 86_400 }))).toBe(`Ada, ${timeText(86_400)}`)
  })
})

describe('the ref labels (IDE-69)', () => {
  it('writes HEAD and its branch as one label, and every other ref by its name', () => {
    expect(refText(main)).toBe('HEAD → main')
    expect(refText(detached)).toBe('HEAD')
    expect(refText(tag)).toBe('v1.0.0')
    expect(refText(feature)).toBe('feature/x')
    expect(refText(origin)).toBe('origin/main')
  })

  it('says in words what a ref is, for the screen reader and the tooltip', () => {
    expect(refWord(tag)).toBe('Tag v1.0.0')
    expect(refWord(feature)).toBe('Zweig feature/x')
    expect(refWord(main)).toBe('Aktueller Zweig main')
    expect(refWord(origin)).toBe('Zweig origin/main auf dem Server')
    expect(refWord(detached)).toBe('HEAD ohne Zweig')
  })

  it('lists all refs in the tooltip, one per line', () => {
    expect(refsHint([main, tag, origin])).toBe(
      'Aktueller Zweig main\nTag v1.0.0\nZweig origin/main auf dem Server',
    )
    expect(refsHint([])).toBe('')
  })

  it('shows up to the limit and counts the rest', () => {
    const refs = [main, tag, feature, origin]
    expect(splitRefs(refs, 3)).toEqual({ shown: [main, tag, feature], hidden: 1 })
    expect(splitRefs(refs, 4)).toEqual({ shown: refs, hidden: 0 })
    expect(splitRefs(refs, undefined)).toEqual({ shown: refs, hidden: 0 })
    expect(splitRefs([], 3)).toEqual({ shown: [], hidden: 0 })
  })

  it('gives the refs to the screen reader as part of the name of the commit', () => {
    expect(commitLabel(commit({ refs: [main, tag] }), info())).toBe(
      'Add chart, a3f9c21, noch nicht gepusht, Aktueller Zweig main, Tag v1.0.0',
    )
  })
})

describe('the time of a commit in the list', () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  const ago = (seconds: number): number => now / 1000 - seconds
  const minute = 60
  const hour = 60 * minute
  const day = 24 * hour

  it('says "gerade eben" for less than a minute, also for a clock that is slightly ahead', () => {
    expect(relativeTimeText(ago(20), now)).toBe('gerade eben')
    expect(relativeTimeText(ago(-30), now)).toBe('gerade eben')
  })

  it('counts minutes, then hours, then days, rounding down', () => {
    expect(relativeTimeText(ago(minute), now)).toBe('vor 1 Minute')
    expect(relativeTimeText(ago(5 * minute + 59), now)).toBe('vor 5 Minuten')
    expect(relativeTimeText(ago(59 * minute), now)).toBe('vor 59 Minuten')
    expect(relativeTimeText(ago(hour), now)).toBe('vor 1 Stunde')
    expect(relativeTimeText(ago(3 * hour + 40 * minute), now)).toBe('vor 3 Stunden')
    expect(relativeTimeText(ago(23 * hour + 59 * minute), now)).toBe('vor 23 Stunden')
    expect(relativeTimeText(ago(day), now)).toBe('gestern')
    expect(relativeTimeText(ago(4 * day + hour), now)).toBe('vor 4 Tagen')
  })

  it('shows the date from a week on', () => {
    expect(relativeTimeText(ago(6 * day + 23 * hour), now)).toBe('vor 6 Tagen')
    expect(relativeTimeText(ago(7 * day), now)).toBe(timeText(ago(7 * day)).split(',')[0])
    expect(relativeTimeText(ago(400 * day), now)).toBe(timeText(ago(400 * day)).split(',')[0])
  })
})
