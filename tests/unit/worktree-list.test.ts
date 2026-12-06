import { describe, expect, it } from 'vitest'
import type { Worktree } from '../../src/shared/git-worktrees'
import {
  changesText,
  copiesText,
  groupLabel,
  sessionIndicator,
  shownWorktrees,
  worktreeActions,
  worktreeRows,
} from '../../src/renderer/src/git/worktree-list'

function worktree(folder: string, patch: Partial<Worktree> = {}): Worktree {
  return {
    folder,
    displayPath: folder,
    name: folder.slice(folder.lastIndexOf('/') + 1),
    branch: null,
    commit: null,
    isMain: false,
    here: false,
    locked: false,
    missing: false,
    copy: null,
    ...patch,
  }
}

const main = worktree('/work/r', { isMain: true, here: true, branch: 'main', displayPath: '.' })
const strangers = (count: number, parent = '/work/r/.claude/worktrees'): Worktree[] =>
  Array.from({ length: count }, (_, index) =>
    worktree(`${parent}/agent-${index}`, { displayPath: `.claude/worktrees/agent-${index}` }),
  )

describe('worktreeRows', () => {
  it('lists every worktree on its own up to two strangers in a folder', () => {
    const rows = worktreeRows([main, ...strangers(2)], new Set())
    expect(rows.map((row) => row.kind)).toEqual(['worktree', 'worktree', 'worktree'])
  })

  it('takes more than two strangers of one folder into one row at the place of the first', () => {
    const copy = worktree('/work/r-kopien/ui', { copy: { name: 'ui' } })
    const rows = worktreeRows([main, ...strangers(3), copy], new Set())
    expect(rows.map((row) => row.kind)).toEqual(['worktree', 'group', 'worktree'])
    const group = rows[1]
    expect(group).toMatchObject({
      kind: 'group',
      label: '3 Kopien von Claude Code',
      id: '/work/r/.claude/worktrees',
      expanded: false,
    })
    expect(group?.kind === 'group' && group.members).toHaveLength(3)
  })

  it('never groups the main folder or the copies Endurance made', () => {
    const made = Array.from({ length: 4 }, (_, index) =>
      worktree(`/work/r-kopien/c${index}`, { copy: { name: `c${index}` } }),
    )
    const rows = worktreeRows([main, ...made], new Set())
    expect(rows.every((row) => row.kind === 'worktree')).toBe(true)
  })

  it('counts strangers per folder, not in all', () => {
    const rows = worktreeRows([main, ...strangers(2), ...strangers(2, '/elsewhere')], new Set())
    expect(rows.every((row) => row.kind === 'worktree')).toBe(true)
  })

  it('shows the members one by one, below the group, once its folder is expanded', () => {
    const rows = worktreeRows([main, ...strangers(3)], new Set(['/work/r/.claude/worktrees']))
    expect(rows.map((row) => row.kind)).toEqual(['worktree', 'group', 'worktree', 'worktree', 'worktree'])
    expect(rows[1]).toMatchObject({ kind: 'group', expanded: true })
    expect(rows.slice(2).every((row) => row.kind === 'worktree' && row.nested)).toBe(true)
  })

  it('names a group of foreign copies by its folder when it is not Claude Code', () => {
    expect(groupLabel('/tmp/stuff', 4)).toBe('4 weitere Kopien in stuff')
    expect(groupLabel('/a/.claude/worktrees', 6)).toBe('6 Kopien von Claude Code')
  })
})

describe('shownWorktrees', () => {
  it('leaves out the worktrees that are folded into a group', () => {
    const rows = worktreeRows([main, ...strangers(3)], new Set())
    expect(shownWorktrees(rows).map((each) => each.folder)).toEqual(['/work/r'])
  })
})

describe('copiesText', () => {
  it('counts the worktrees besides the one that is open', () => {
    expect(copiesText([main])).toBe('keine weiteren Kopien')
    expect(copiesText([main, ...strangers(1)])).toBe('1 Kopie')
    expect(copiesText([main, ...strangers(8)])).toBe('8 Kopien')
  })
})

describe('changesText', () => {
  it('says nothing while counting, and says what it knows after', () => {
    expect(changesText(undefined)).toBeNull()
    expect(changesText(null)).toBe('Änderungen unbekannt')
    expect(changesText(0)).toBe('keine Änderungen')
    expect(changesText(1)).toBe('1 Änderung')
    expect(changesText(14)).toBe('14 Änderungen')
  })
})

describe('worktreeActions', () => {
  const none = { projectRoots: [], sessionFolders: [] }
  const made = worktree('/work/r-kopien/ui', { copy: { name: 'ui' }, branch: 'claude/ui' })

  it('opens everything but the worktree the project is in and one that is gone', () => {
    expect(worktreeActions(made, none)).toMatchObject({ open: true, reveal: true })
    expect(worktreeActions(main, none)).toMatchObject({ open: false, reveal: true })
    const gone = worktree('/work/gone', { missing: true })
    expect(worktreeActions(gone, none)).toMatchObject({ open: false, reveal: false })
    const otherMain = worktree('/work/other', { isMain: true })
    expect(worktreeActions(otherMain, none)).toMatchObject({ open: true, reveal: true })
  })

  it('offers removal for copies of Endurance only', () => {
    expect(worktreeActions(made, none).remove).toEqual({ kind: 'ready' })
    expect(worktreeActions(main, none).remove).toEqual({ kind: 'none' })
    expect(worktreeActions(worktree('/work/stranger'), none).remove).toEqual({ kind: 'none' })
  })

  it('says why a copy cannot be removed now', () => {
    const reason = (users: Parameters<typeof worktreeActions>[1], patch: Partial<Worktree> = {}) => {
      const state = worktreeActions({ ...made, ...patch }, users).remove
      return state.kind === 'blocked' ? state.reason : state.kind
    }
    expect(reason(none, { locked: true })).toContain('gesperrt')
    expect(reason({ projectRoots: ['/work/r-kopien/ui'], sessionFolders: [] })).toContain(
      'Projekt-Tab',
    )
    expect(reason({ projectRoots: ['/work/r-kopien/ui/app'], sessionFolders: [] })).toContain(
      'Projekt-Tab',
    )
    expect(reason({ projectRoots: [], sessionFolders: ['/work/r-kopien/ui'] })).toContain(
      'Claude-Sitzung',
    )
    expect(reason(none, { missing: true })).toContain('nicht mehr da')
    // A copy that only has a similar name is not the one in use.
    expect(reason({ projectRoots: ['/work/r-kopien/ui2'], sessionFolders: [] })).toBe('ready')
  })
})

describe('sessionIndicator', () => {
  const tab = (id: string, phase: 'working' | 'waiting') => ({
    id,
    status: 'running' as const,
    activity: { phase, waitingReason: null, errorType: null },
  })
  const copies = { a: { folder: '/work/r-kopien/ui' }, b: { folder: '/work/r-kopien/ui' } }

  it('lets a session that waits win over one that works', () => {
    const tabs = [tab('a', 'working'), tab('b', 'waiting')]
    expect(sessionIndicator('/work/r-kopien/ui', tabs, copies)).toBe('waiting')
  })

  it('ignores sessions that run elsewhere', () => {
    expect(sessionIndicator('/work/r-kopien/other', [tab('a', 'working')], copies)).toBeNull()
  })
})
