import { describe, expect, it } from 'vitest'
import {
  projectIndicator,
  projectIndicatorDescription,
  projectIndicatorText,
  projectStatus,
  runningSessionGroups,
  sessionMark,
  totalSummaryText,
} from '../../src/renderer/src/claude/status-summary'
import type { ClaudeSessionStatus, ClaudeTab } from '../../src/renderer/src/stores/claude'
import type { ClaudePhase } from '../../src/shared/claude-status'

type Session = Pick<ClaudeTab, 'status' | 'activity'> & Partial<Pick<ClaudeTab, 'unseen'>>

const session = (phase: ClaudePhase, status: ClaudeSessionStatus = 'running'): Session => ({
  status,
  activity: {
    phase,
    waitingReason: phase === 'waiting' ? 'permission' : null,
    errorType: null,
  },
})

describe('the mark of a session tab', () => {
  it.each(['idle', 'working', 'waiting', 'done', 'error', 'ended'] as const)(
    'is its own one for "%s"',
    (phase) => {
      expect(sessionMark(session(phase))).toBe(phase)
    },
  )

  it('is none as long as claude has reported nothing', () => {
    expect(sessionMark(session('starting', 'starting'))).toBeNull()
    expect(sessionMark(session('starting'))).toBeNull()
  })

  it('shows a report that arrives before the start of claude is confirmed', () => {
    expect(sessionMark(session('waiting', 'starting'))).toBe('waiting')
  })

  it('is "ended" once the process has ended, whatever claude reported last', () => {
    expect(sessionMark(session('working', 'exited'))).toBe('ended')
    expect(sessionMark(session('waiting', 'exited'))).toBe('ended')
    expect(sessionMark(session('starting', 'exited'))).toBe('ended')
  })

  it('is "error" for a claude that could not be started', () => {
    expect(sessionMark(session('starting', 'failed'))).toBe('error')
  })
})

describe('what a project tab says', () => {
  it('says nothing without a session that works or waits', () => {
    expect(projectIndicator([])).toBeNull()
    const quiet = (['starting', 'idle', 'done', 'error', 'ended'] as const).map((phase) =>
      session(phase),
    )
    expect(projectIndicator(quiet)).toBeNull()
  })

  it('says that claude works if one session does', () => {
    expect(projectIndicator([session('done'), session('working')])).toBe('working')
  })

  it('lets a waiting session win over a working one, in either order', () => {
    expect(projectIndicator([session('working'), session('waiting')])).toBe('waiting')
    expect(projectIndicator([session('waiting'), session('working')])).toBe('waiting')
  })

  it('does not count a session whose claude is gone', () => {
    expect(projectIndicator([session('waiting', 'exited'), session('working')])).toBe('working')
    expect(projectIndicator([session('working', 'exited')])).toBeNull()
    expect(projectIndicator([session('waiting', 'failed')])).toBeNull()
  })

  it('has German words for both', () => {
    expect(projectIndicatorText.working).toBe('Claude arbeitet')
    expect(projectIndicatorText.waiting).toBe('wartet auf dich')
  })

  it('counts the sessions that wait (IDE-127)', () => {
    expect(projectStatus([])).toBeNull()
    expect(projectStatus([session('working'), session('working')])).toEqual({
      indicator: 'working',
      waiting: 0,
    })
    expect(projectStatus([session('waiting'), session('working')])).toEqual({
      indicator: 'waiting',
      waiting: 1,
    })
    expect(
      projectStatus([
        session('waiting'),
        session('waiting'),
        session('working'),
        session('waiting', 'exited'),
        session('idle'),
      ]),
    ).toEqual({ indicator: 'waiting', waiting: 2 })
  })

  describe('a session that has finished or failed unseen (IDE-191)', () => {
    const unseen = (phase: ClaudePhase, status: ClaudeSessionStatus = 'running'): Session => ({
      ...session(phase, status),
      unseen: true,
    })

    it('says so, until somebody has looked', () => {
      expect(projectIndicator([unseen('done')])).toBe('done')
      expect(projectIndicator([unseen('error')])).toBe('error')
      expect(projectIndicator([session('done'), session('error')])).toBeNull()
    })

    it('ranks them: waiting, then failed, then working, then finished', () => {
      expect(projectIndicator([unseen('done'), session('working')])).toBe('working')
      expect(projectIndicator([unseen('done'), unseen('error')])).toBe('error')
      expect(projectIndicator([unseen('error'), session('working')])).toBe('error')
      expect(projectIndicator([unseen('error'), session('waiting')])).toBe('waiting')
    })

    it('does not count a session whose claude is gone', () => {
      expect(projectIndicator([unseen('done', 'exited')])).toBeNull()
    })

    it('has words, and counts no waiting sessions', () => {
      expect(projectStatus([unseen('done')])).toEqual({ indicator: 'done', waiting: 0 })
      expect(projectIndicatorDescription({ indicator: 'done', waiting: 0 })).toBe(
        'Claude ist fertig',
      )
      expect(projectIndicatorDescription({ indicator: 'error', waiting: 0 })).toBe(
        'Claude meldet einen Fehler',
      )
    })
  })

  it('names the status in words, with the number of sessions that wait (IDE-127)', () => {
    expect(projectIndicatorDescription({ indicator: 'working', waiting: 0 })).toBe(
      'Claude arbeitet',
    )
    expect(projectIndicatorDescription({ indicator: 'waiting', waiting: 1 })).toBe(
      'wartet auf dich',
    )
    expect(projectIndicatorDescription({ indicator: 'waiting', waiting: 3 })).toBe(
      '3 Sitzungen warten auf dich',
    )
  })
})

describe('the sessions of all projects, in the status bar', () => {
  const project = (name: string, ...tabs: Session[]) => ({ name, tabs })

  it('says nothing without a session', () => {
    expect(totalSummaryText([])).toBe('')
    expect(totalSummaryText([project('weather'), project('cash')])).toBe('')
  })

  it('counts one session', () => {
    expect(totalSummaryText([project('weather', session('working'))])).toBe('1 Claude-Sitzung')
  })

  it('counts the sessions of all projects, whatever they do', () => {
    const projects = [
      project('weather', session('starting', 'starting'), session('idle'), session('working')),
      project('cash', session('done'), session('error')),
    ]
    expect(totalSummaryText(projects)).toBe('5 Claude-Sitzungen')
  })

  it('names the project of a waiting session', () => {
    const projects = [
      project('weather', session('working')),
      project('cash', session('waiting')),
    ]
    expect(totalSummaryText(projects)).toBe('2 Claude-Sitzungen, 1 wartet in cash')
  })

  it('counts several waiting sessions of one project', () => {
    const projects = [project('cash', session('waiting'), session('waiting'))]
    expect(totalSummaryText(projects)).toBe('2 Claude-Sitzungen, 2 warten in cash')
  })

  it('names every project with a waiting session, in tab order', () => {
    const two = [
      project('weather', session('waiting'), session('working')),
      project('photos', session('done')),
      project('cash', session('waiting'), session('idle')),
    ]
    expect(totalSummaryText(two)).toBe('5 Claude-Sitzungen, 2 warten in weather und cash')

    const three = [
      project('weather', session('waiting')),
      project('photos', session('waiting'), session('waiting')),
      project('cash', session('waiting')),
    ]
    expect(totalSummaryText(three)).toBe(
      '4 Claude-Sitzungen, 4 warten in weather, photos und cash',
    )
  })

  it('does not count a session whose claude is gone', () => {
    const projects = [
      project('weather', session('ended'), session('waiting', 'exited')),
      project('cash', session('waiting', 'failed'), session('working')),
    ]
    expect(totalSummaryText(projects)).toBe('1 Claude-Sitzung')
    expect(totalSummaryText(projects.slice(0, 1))).toBe('')
  })
})

describe('the list of running sessions behind the status bar', () => {
  const tab = (id: string, title: string, phase: ClaudePhase, status?: ClaudeSessionStatus) => ({
    id,
    title,
    ...session(phase, status),
  })
  const project = (
    id: string,
    tabs: ReturnType<typeof tab>[],
    copies: Record<string, { name: string; folder: string; branch: string | null }> = {},
  ) => ({ id, name: id, tabs, copies })

  it('is empty without a running session', () => {
    expect(runningSessionGroups([])).toEqual([])
    expect(
      runningSessionGroups([project('cash', [tab('a', 'one', 'working', 'exited')])]),
    ).toEqual([])
  })

  it('groups the running sessions by project and leaves out the ended ones', () => {
    const groups = runningSessionGroups([
      project('weather', [tab('a', 'one', 'working'), tab('b', 'two', 'ended', 'exited')]),
      project('cash', [tab('c', 'three', 'idle')]),
    ])

    expect(groups.map(({ projectId, sessions }) => [projectId, sessions.map(({ id }) => id)])).toEqual([
      ['weather', ['a']],
      ['cash', ['c']],
    ])
  })

  it('puts waiting sessions on top, within a project and among the projects', () => {
    const groups = runningSessionGroups([
      project('weather', [tab('a', 'one', 'working')]),
      project('cash', [tab('b', 'two', 'working'), tab('c', 'three', 'waiting')]),
    ])

    expect(groups.map(({ projectId }) => projectId)).toEqual(['cash', 'weather'])
    expect(groups[0]?.sessions.map(({ id }) => id)).toEqual(['c', 'b'])
  })

  it('says what each session does and whether it works in a copy', () => {
    const [group] = runningSessionGroups([
      project(
        'cash',
        [tab('a', 'one', 'waiting'), tab('b', 'two', 'working')],
        { b: { name: 'wip', folder: '/x/cash-kopien/wip', branch: 'wip' } },
      ),
    ])

    expect(group?.sessions).toEqual([
      { id: 'a', title: 'one', state: 'wartet auf dich (Erlaubnis)', waiting: true, copy: null },
      { id: 'b', title: 'two', state: 'arbeitet', waiting: false, copy: 'wip' },
    ])
  })
})
