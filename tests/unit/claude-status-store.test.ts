// The contract that the rest of the app builds on: one status per session, and its changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStatusStore, type ClaudeStatusStore } from '../../src/main/claude/status/store'
import type { ClaudeStatus, ClaudeStatusChange } from '../../src/shared/claude-status'
import * as f from './claude-status-fixtures'

let store: ClaudeStatusStore
let changes: ClaudeStatusChange[]

beforeEach(() => {
  store = createStatusStore()
  changes = []
  store.onChange((change) => changes.push(change))
  store.add('one', 'weather')
})
afterEach(() => vi.restoreAllMocks())

const status = (
  phase: ClaudeStatus['phase'],
  more: Partial<ClaudeStatus> = {},
): ClaudeStatus => ({ phase, waitingReason: null, errorType: null, ...more })

type Hook = ReturnType<typeof f.prompt>
const hook = (event: Hook, id = 'one'): void => store.signal(id, { source: 'hook', event })
const report = (
  state: 'idle' | 'working' | 'blocked' | 'done' | 'error',
  kind?: 'question',
): void => store.signal('one', { source: 'programStatus', report: { state, kind } })

describe('the status of the sessions', () => {
  it('starts as "starting", without a change to tell', () => {
    expect(store.get('one')).toEqual({
      sessionId: 'one',
      projectId: 'weather',
      claudeSessionId: null,
      status: status('starting'),
    })
    expect(changes).toEqual([])
  })

  it('tells every change with the session, its project, the old and the new status', () => {
    report('working')
    report('blocked', 'question')

    expect(changes).toEqual([
      {
        sessionId: 'one',
        projectId: 'weather',
        previous: status('starting'),
        current: status('working'),
      },
      {
        sessionId: 'one',
        projectId: 'weather',
        previous: status('working'),
        current: status('waiting', { waitingReason: 'question' }),
      },
    ])
    expect(store.get('one')?.status).toEqual(changes[1]?.current)
  })

  it('says nothing when nothing that it shows changes', () => {
    report('working')
    report('working')
    hook(f.preTool('ls'))
    hook(f.postToolBatch())

    expect(changes).toHaveLength(1)
  })

  it('tells that only the reason of the waiting changed', () => {
    report('blocked')
    report('blocked', 'question')

    expect(changes.map(({ current }) => [current.phase, current.waitingReason])).toEqual([
      ['waiting', 'permission'],
      ['waiting', 'question'],
    ])
  })

  it('adds the kind of an error when the hook brings it after the report', () => {
    report('error')
    hook(f.stopFailure('rate_limit'))

    expect(changes.map(({ previous, current }) => [previous.errorType, current])).toEqual([
      [null, status('error')],
      [null, status('error', { errorType: 'rate_limit' })],
    ])
  })

  it('shows the kind of an error only while there is one', () => {
    report('error')
    hook(f.stopFailure('rate_limit'))
    // The report of the next turn can be there before the hook of its prompt.
    report('working')

    expect(store.get('one')?.status).toEqual(status('working'))
  })

  it('does not pass on a kind of error that is not a plain word', () => {
    report('error')
    hook(f.stopFailure('<img src=x>'))

    expect(store.get('one')?.status).toEqual(status('error'))
  })

  it('keeps the id that claude gives itself, if it is one that claude could resume', () => {
    store.signal('one', {
      source: 'hook',
      event: f.hook('SessionStart', { source: 'clear', session_id: '--dangerously' }),
    })
    expect(store.get('one')?.claudeSessionId).toBeNull()

    hook(f.prompt())

    expect(store.get('one')?.claudeSessionId).toBe(f.SESSION_ID)
  })

  it('does not let an id that claude could not resume take the place of a good one', () => {
    hook(f.prompt())
    store.signal('one', {
      source: 'hook',
      event: f.hook('PostToolUse', { session_id: 'not-an-id' }),
    })

    expect(store.get('one')?.claudeSessionId).toBe(f.SESSION_ID)
  })

  it('keeps sessions apart, and ignores signals for one that it does not have', () => {
    store.add('two', 'cash')
    hook(f.prompt(), 'two')
    hook(f.prompt(), 'unknown')

    expect(store.list().map(({ sessionId, status: { phase } }) => [sessionId, phase])).toEqual([
      ['one', 'starting'],
      ['two', 'working'],
    ])
    expect(changes.map(({ sessionId, projectId }) => [sessionId, projectId])).toEqual([
      ['two', 'cash'],
    ])
  })

  it('tells that a session which is removed has ended, once', () => {
    report('blocked')
    store.remove('one')
    store.remove('one')
    report('working')

    expect(changes.map(({ current }) => current.phase)).toEqual(['waiting', 'ended'])
    expect(store.get('one')).toBeUndefined()
    expect(store.list()).toEqual([])
  })

  it('says nothing more about a session that had ended when it is removed', () => {
    store.signal('one', { source: 'exit' })
    store.remove('one')

    expect(changes.map(({ current }) => current)).toEqual([status('ended')])
  })

  it('removes the sessions of one project, or all of them', () => {
    store.add('two', 'cash')
    store.add('three', 'weather')

    store.removeProject('weather')
    expect(store.list().map(({ sessionId }) => sessionId)).toEqual(['two'])

    store.clear()
    expect(store.list()).toEqual([])
    expect(changes.map(({ sessionId }) => sessionId)).toEqual(['one', 'three', 'two'])
  })

  it('goes on if a listener fails, and stops telling one that unsubscribed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    store = createStatusStore()
    store.onChange(() => {
      throw new Error('broken')
    })
    const heard: string[] = []
    const unsubscribe = store.onChange(({ current }) => heard.push(current.phase))
    store.add('one', 'weather')

    report('working')
    unsubscribe()
    report('done')

    expect(heard).toEqual(['working'])
    expect(store.get('one')?.status.phase).toBe('done')
    expect(error).toHaveBeenCalled()
  })
})
