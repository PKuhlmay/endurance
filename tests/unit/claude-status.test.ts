// The status mapping, ported from a stage-0 probe. Payload shapes were recorded from
// Claude Code 2.1.332 and reduced to the fields the mapping reads; ids and texts are placeholders.
import { describe, expect, it } from 'vitest'
import { parseHookEvent, type HookEvent } from '../../src/main/claude/status/hook-event'
import {
  parseProgramStatus,
  type ProgramStatusReport,
} from '../../src/main/claude/status/program-status'
import {
  INITIAL_STATUS,
  reduce,
  type SessionStatus,
  type Signal,
} from '../../src/main/claude/status/state'
import * as f from './claude-status-fixtures'

const base64 = (text: string) => Buffer.from(text).toString('base64')

describe('parseProgramStatus', () => {
  it('reads state, kind and the base64 message of a blocked report', () => {
    const data = `state=blocked:app=claude-code:kind=question:msg=${base64('answer: Tea or coffee?')}`
    expect(parseProgramStatus(data)).toEqual({
      state: 'blocked',
      kind: 'question',
      message: 'answer: Tea or coffee?',
    })
  })

  it('keeps the record id of a subagent report', () => {
    expect(parseProgramStatus('state=working:app=claude-code:id=a1b2c3')).toEqual({
      state: 'working',
      id: 'a1b2c3',
    })
  })

  it('decodes the message as UTF-8', () => {
    expect(parseProgramStatus(`state=error:msg=${base64('Verbindung getrennt — später')}`)).toEqual({
      state: 'error',
      message: 'Verbindung getrennt — später',
    })
  })

  it('rejects a report with an unknown or missing state but accepts clear', () => {
    expect(parseProgramStatus('state=clear')).toEqual({ state: 'clear' })
    expect(parseProgramStatus('state=sleeping')).toBeNull()
    expect(parseProgramStatus('app=claude-code')).toBeNull()
  })
})

const hooks = (...events: HookEvent[]): Signal[] =>
  events.map((event) => ({ source: 'hook', event }))
const osc = (...reports: ProgramStatusReport[]): Signal[] =>
  reports.map((report) => ({ source: 'programStatus', report }))
const run = (signals: Signal[], from: SessionStatus = INITIAL_STATUS) =>
  signals.reduce(reduce, from)
const phases = (signals: Signal[]) => {
  let status = INITIAL_STATUS
  return signals.map((signal) => (status = reduce(status, signal)).phase)
}

describe('hooks only', () => {
  it('walks through working, waiting, working and done', () => {
    expect(
      phases(
        hooks(
          f.sessionStart(),
          f.prompt(),
          f.preTool('touch a'),
          f.permission('touch a'),
          f.postTool('touch a'),
          f.stop(),
        ),
      ),
    ).toEqual(['idle', 'working', 'working', 'waiting', 'working', 'done'])
  })

  it('remembers the Claude session id', () => {
    expect(run(hooks(f.sessionStart('resume'))).claudeSessionId).toBe(f.SESSION_ID)
  })

  it('keeps working when SessionStart reports a compaction in the middle of a turn', () => {
    expect(run(hooks(f.prompt(), f.sessionStart('compact'))).phase).toBe('working')
  })

  it('tells a permission request from a question by the tool name', () => {
    expect(run(hooks(f.prompt(), f.permission('touch a'))).waitingReason).toBe('permission')
    expect(run(hooks(f.prompt(), f.askPermission())).waitingReason).toBe('question')
  })

  it('keeps the question reason when the permission_prompt notification follows', () => {
    const status = run(hooks(f.prompt(), f.askPermission(), f.notification('permission_prompt')))
    expect(status).toMatchObject({ phase: 'waiting', waitingReason: 'question' })
  })

  it('treats a permission_prompt without PermissionRequest as waiting', () => {
    const status = run(hooks(f.prompt(), f.notification('permission_prompt')))
    expect(status).toMatchObject({ phase: 'waiting', waitingReason: 'permission' })
  })

  it('resumes working once a question is answered although tool_input changed', () => {
    expect(run(hooks(f.prompt(), f.askPermission(), f.askAnswered())).phase).toBe('working')
  })

  it('stays done when idle_prompt arrives a minute after Stop', () => {
    expect(run(hooks(f.prompt(), f.stop(), f.notification('idle_prompt'))).phase).toBe('done')
  })

  it('keeps the error when idle_prompt follows StopFailure', () => {
    const status = run(
      hooks(f.prompt(), f.stopFailure('server_error'), f.notification('idle_prompt')),
    )
    expect(status).toMatchObject({ phase: 'error', errorType: 'server_error' })
  })

  it('ignores the internal SubagentStop that follows Stop', () => {
    expect(run(hooks(f.prompt(), f.stop(), f.subagentStop('internal'))).phase).toBe('done')
  })

  it('keeps waiting when an internal SubagentStop arrives while a dialog is open', () => {
    const signals = hooks(f.prompt(), f.permission('touch a', 'sub'), f.subagentStop('internal'))
    expect(run(signals).phase).toBe('waiting')
  })

  it('is still working when Stop lists a running background subagent', () => {
    const signals = hooks(f.prompt(), f.stop([{ type: 'subagent', status: 'running' }]))
    expect(run(signals).phase).toBe('working')
  })

  it('is done when only a background shell is still running', () => {
    const signals = hooks(f.prompt(), f.stop([{ type: 'shell', status: 'running' }]))
    expect(run(signals).phase).toBe('done')
  })

  it('keeps waiting for a subagent dialog when the main agent stops', () => {
    const signals = hooks(
      f.prompt(),
      f.permission('touch a', 'sub'),
      f.stop([{ type: 'subagent', status: 'running' }]),
    )
    expect(run(signals).phase).toBe('waiting')
  })

  it('keeps waiting while another agent finishes its own tool', () => {
    const signals = hooks(
      f.prompt(),
      f.permission('touch a', 'sub'),
      f.preTool('ls'),
      f.postTool('ls'),
      f.postToolBatch(),
    )
    expect(run(signals).phase).toBe('waiting')
  })

  it('waits until every open request is resolved', () => {
    const first = hooks(f.prompt(), f.permission('touch a', 'one'), f.permission('touch b', 'two'))
    const afterOne = run(hooks(f.postTool('touch a', 'one')), run(first))
    expect(afterOne.phase).toBe('waiting')
    expect(run(hooks(f.postTool('touch b', 'two')), afterOne).phase).toBe('working')
  })

  it('does not serialize the input of a tool result when no request is open (IDE-187)', () => {
    let serialized = 0
    // What `Write` carries: a whole file.
    const input = {
      toJSON: () => {
        serialized++
        return { content: 'x'.repeat(1000) }
      },
    }
    const result = f.hook('PostToolUse', { tool_name: 'Write', tool_input: input })

    run(hooks(f.prompt(), f.hook('PreToolUse', { tool_name: 'Write', tool_input: input }), result))
    expect(serialized).toBe(0)

    // With a request open, the result is matched by what was asked, so the input is read.
    const asked = f.hook('PermissionRequest', { tool_name: 'Write', tool_input: input })
    expect(run(hooks(f.prompt(), asked, result)).openRequests).toEqual([])
    expect(serialized).toBeGreaterThan(0)
  })

  it('drops the request of a subagent that stops without running the tool', () => {
    const signals = hooks(f.prompt(), f.permission('touch a', 'sub'), f.subagentStop('sub'))
    expect(run(signals).phase).toBe('working')
  })

  it('forgets a silently denied request with the next prompt', () => {
    const signals = hooks(f.prompt(), f.permission('touch a'), f.prompt(), f.preTool('ls'))
    expect(run(signals).phase).toBe('working')
  })

  it('becomes idle when a tool failure was caused by an interrupt', () => {
    const interrupted = f.hook('PostToolUseFailure', { tool_name: 'Bash', is_interrupt: true })
    expect(run(hooks(f.prompt(), interrupted)).phase).toBe('idle')
  })

  it('ends on SessionEnd and keeps the reason', () => {
    const status = run(hooks(f.sessionStart(), f.sessionEnd('prompt_input_exit')))
    expect(status).toMatchObject({ phase: 'ended', endReason: 'prompt_input_exit' })
  })

  it('does not end when the process continues after /clear or /resume', () => {
    expect(run(hooks(f.prompt(), f.stop(), f.sessionEnd('clear'))).phase).toBe('idle')
    expect(run(hooks(f.prompt(), f.stop(), f.sessionEnd('resume'))).phase).toBe('idle')
  })

  it('ends when the terminal process exits without any hook', () => {
    expect(run([...hooks(f.prompt()), { source: 'exit' }]).phase).toBe('ended')
  })
})

describe('with OSC 7501 reports', () => {
  it('shows the trust dialog as waiting before any hook fired', () => {
    expect(run(osc({ state: 'blocked', kind: 'permission' }))).toMatchObject({
      phase: 'waiting',
      waitingReason: 'permission',
    })
  })

  it('is working again as soon as a permission is granted, without any hook', () => {
    const signals = [
      ...osc({ state: 'working' }),
      ...hooks(f.preTool('sleep 40')),
      ...osc({ state: 'blocked', kind: 'permission' }),
      ...hooks(f.permission('sleep 40')),
      ...osc({ state: 'working' }),
    ]
    expect(run(signals).phase).toBe('working')
  })

  it('leaves waiting after a denial, which fires no hook', () => {
    const signals = [
      ...osc({ state: 'working' }, { state: 'blocked', kind: 'permission' }),
      ...hooks(f.permission('touch a')),
      ...osc({ state: 'working' }, { state: 'idle' }),
    ]
    expect(run(signals).phase).toBe('idle')
  })

  it('does not let a late hook override the reported state', () => {
    const signals = [
      ...osc({ state: 'working' }, { state: 'idle' }),
      ...hooks(f.postToolBatch()),
    ]
    expect(run(signals).phase).toBe('idle')
  })

  it('still takes session id, error type and end reason from hooks', () => {
    const status = run([
      ...osc({ state: 'working' }, { state: 'error' }),
      ...hooks(f.stopFailure('rate_limit')),
    ])
    expect(status).toMatchObject({ claudeSessionId: f.SESSION_ID, errorType: 'rate_limit' })
    expect(run(hooks(f.sessionEnd('other')), status)).toMatchObject({
      phase: 'ended',
      endReason: 'other',
    })
  })

  it('stays working while a subagent record is working, until it is cleared', () => {
    const running = run(
      osc({ state: 'working' }, { state: 'working', id: 'sub' }, { state: 'done' }),
    )
    expect(running.phase).toBe('working')
    expect(run(osc({ state: 'clear', id: 'sub' }), running).phase).toBe('done')
  })

  it('shows a blocked subagent record as waiting', () => {
    const signals = osc({ state: 'working' }, { state: 'blocked', id: 'sub', kind: 'question' })
    expect(run(signals)).toMatchObject({ phase: 'waiting', waitingReason: 'question' })
  })

  it('keeps the last state when all records are cleared', () => {
    expect(run(osc({ state: 'done' }, { state: 'clear' })).phase).toBe('done')
  })
})

describe('reports from a terminal, which anything can write to', () => {
  it('make one short, clean line of the message', () => {
    const text = `a\r\n\u001b]0;evil\u0007‮b ${'x'.repeat(2000)}`
    const message = parseProgramStatus(`state=error:msg=${base64(text)}`)?.message ?? ''
    expect(message).toHaveLength(500)
    expect(message.startsWith('a ]0;evil b x')).toBe(true)
  })

  it.each(['bad\u0007id', 'two words', 'x'.repeat(201)])(
    'are dropped with the record id %j, and not taken for the main session',
    (id) => {
      expect(parseProgramStatus(`state=blocked:id=${id}`)).toBeNull()
    },
  )

  it('cannot make the status grow without end', () => {
    const many = Array.from({ length: 300 }, (_, index) => `agent-${index}`)
    const status = run(osc(...many.map((id) => ({ state: 'working' as const, id }))))
    expect(Object.keys(status.records)).toHaveLength(100)
    // The main session is still heard.
    expect(run(osc({ state: 'blocked', kind: 'permission' }), status).phase).toBe('waiting')
  })
})

describe('hook payloads of unknown origin', () => {
  const notEvents: unknown[] = [null, 7, 'Stop', [], {}, { hook_event_name: 'Stop' }]

  it.each(notEvents.map((payload) => ({ payload })))('is no hook event: $payload', ({ payload }) => {
    expect(parseHookEvent(payload)).toBeNull()
  })

  it('takes a name or an id only if it is short', () => {
    const long = 'x'.repeat(201)
    expect(parseHookEvent({ hook_event_name: long, session_id: 'a' })).toBeNull()
    expect(parseHookEvent({ hook_event_name: 'Stop', session_id: long })).toBeNull()
  })

  it('takes over only what has the expected type', () => {
    const event = parseHookEvent({
      hook_event_name: 'Stop',
      session_id: 'a',
      agent_id: 7,
      error: { text: 'x' },
      is_interrupt: 'yes',
      background_tasks: [null, 'x', { type: 'subagent' }, { type: 'shell', status: 'running' }],
      last_assistant_message: 'dropped',
    })
    expect(event).toEqual({
      hook_event_name: 'Stop',
      session_id: 'a',
      background_tasks: [{ type: 'shell', status: 'running' }],
    })
    expect(parseHookEvent({ ...event, background_tasks: 'none' })).toEqual({
      hook_event_name: 'Stop',
      session_id: 'a',
    })
  })

  it('cannot open requests without end', () => {
    const asked = Array.from({ length: 300 }, (_, index) => f.permission(`touch ${index}`))
    expect(run(hooks(...asked)).openRequests).toHaveLength(100)
  })
})
