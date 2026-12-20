/**
 * Pure mapping: hook events, OSC 7501 reports and the end of the process → status. Hooks alone
 * are wrong in several cases (Esc and "No" fire none), so OSC 7501 moves the phase as soon as
 * there has been a report.
 */
import type { ClaudePhase, ClaudeWaitingReason } from '../../../shared/claude-status'
import type { HookEvent } from './hook-event'
import type { ProgramStatusReport } from './program-status'

/** A permission dialog or question that hooks have announced and not yet seen resolved. */
interface OpenRequest {
  agentId: string
  toolName: string
  input: string
  reason: ClaudeWaitingReason
}

export interface SessionStatus {
  phase: ClaudePhase
  waitingReason?: ClaudeWaitingReason
  claudeSessionId?: string
  errorType?: string
  endReason?: string
  openRequests: readonly OpenRequest[]
  /** Latest OSC 7501 report per record; the main session uses the empty id. */
  records: Readonly<Record<string, ProgramStatusReport>>
  /** Once true, only OSC 7501 moves the phase; hooks add details and report the end. */
  usesProgramStatus: boolean
}

export type Signal =
  | { source: 'hook'; event: HookEvent }
  | { source: 'programStatus'; report: ProgramStatusReport }
  /** The terminal process is gone. */
  | { source: 'exit' }

export const INITIAL_STATUS: SessionStatus = {
  phase: 'starting',
  openRequests: [],
  records: {},
  usesProgramStatus: false,
}

/** Tools whose tool_input gains the user's answer before PostToolUse fires. */
const INPUT_CHANGING_TOOLS: Readonly<Record<string, ClaudeWaitingReason>> = {
  AskUserQuestion: 'question',
  ExitPlanMode: 'plan',
}

/** Background tasks that keep Claude busy after the main agent stopped (unlike e.g. a shell). */
const BUSY_TASK_TYPES: readonly string[] = ['subagent', 'workflow', 'teammate']

/** SessionEnd reasons after which the same process carries on with another conversation. */
const CONTINUING_END_REASONS: readonly string[] = ['clear', 'resume']

/** Far more than claude has at once; beyond it, junk must not grow without end. */
const OPEN_REQUEST_LIMIT = 100
const RECORD_LIMIT = 100

const QUESTION_NOTIFICATIONS: readonly string[] = [
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]

function enter(
  status: SessionStatus,
  phase: ClaudePhase,
  reason?: ClaudeWaitingReason,
): SessionStatus {
  const rest = { ...status }
  delete rest.waitingReason
  return reason ? { ...rest, phase, waitingReason: reason } : { ...rest, phase }
}

/** Moves to `phase`, unless a request is still open: that one wins. */
function proceed(status: SessionStatus, phase: ClaudePhase = 'working'): SessionStatus {
  const open = status.openRequests.at(-1)
  return open ? enter(status, 'waiting', open.reason) : enter(status, phase)
}

function dropAgent(status: SessionStatus, agentId: string): SessionStatus {
  return { ...status, openRequests: status.openRequests.filter((r) => r.agentId !== agentId) }
}

/** PermissionRequest has no tool_use_id, so a result is matched by agent, tool and input. */
function resolveRequest(status: SessionStatus, event: HookEvent): SessionStatus {
  // Most results have no request to settle, and `Write` carries a whole file as its input.
  if (status.openRequests.length === 0) return status
  const agentId = event.agent_id ?? ''
  const toolName = event.tool_name ?? ''
  const input = JSON.stringify(event.tool_input)
  const index = status.openRequests.findIndex(
    (r) =>
      r.agentId === agentId &&
      r.toolName === toolName &&
      (r.input === input || toolName in INPUT_CHANGING_TOOLS),
  )
  if (index < 0) return status
  return { ...status, openRequests: status.openRequests.toSpliced(index, 1) }
}

/** What claude can be asked to resume. */
export const isClaudeSessionId = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** Mapping from hook events alone. Esc and "No" fire no hook: see README, known gaps. */
function reduceHook(status: SessionStatus, event: HookEvent): SessionStatus {
  // A hook could say anything: what is no id of a session leaves the last good one in place. So
  // does the end of a session, which names the one that is over, not what there is to resume.
  const names = event.hook_event_name !== 'SessionEnd' && isClaudeSessionId(event.session_id)
  const claudeSessionId = names ? event.session_id : status.claudeSessionId
  const next: SessionStatus = { ...status, claudeSessionId }
  const agentId = event.agent_id ?? ''

  switch (event.hook_event_name) {
    case 'SessionStart':
      // Compaction restarts the "session" in the middle of a turn.
      if (event.source === 'compact') return next
      return enter({ ...next, openRequests: [] }, 'idle')

    case 'UserPromptSubmit': {
      // A new main prompt proves that no main dialog is open, e.g. after a silent denial.
      const rest = { ...dropAgent(next, '') }
      delete rest.errorType
      return proceed(rest)
    }

    case 'PreToolUse':
    case 'SubagentStart':
    case 'ElicitationResult':
      return proceed(next)

    case 'PermissionRequest': {
      const toolName = event.tool_name ?? ''
      const reason = INPUT_CHANGING_TOOLS[toolName] ?? 'permission'
      const request = { agentId, toolName, input: JSON.stringify(event.tool_input), reason }
      return enter(
        { ...next, openRequests: [...next.openRequests, request].slice(-OPEN_REQUEST_LIMIT) },
        'waiting',
        reason,
      )
    }

    case 'PostToolUse':
    case 'PermissionDenied':
      return proceed(resolveRequest(next, event))

    case 'PostToolUseFailure':
      if (event.is_interrupt) return proceed(dropAgent(next, agentId), 'idle')
      return proceed(resolveRequest(next, event))

    case 'PostToolBatch':
      return proceed(dropAgent(next, agentId))

    case 'Notification': {
      const type = event.notification_type ?? ''
      if (QUESTION_NOTIFICATIONS.includes(type)) return enter(next, 'waiting', 'question')
      // Questions raise permission_prompt too, so a known request keeps its own reason.
      if (type === 'permission_prompt' && next.openRequests.length === 0) {
        return enter(next, 'waiting', 'permission')
      }
      // Notably idle_prompt: it follows 60 s after Stop and StopFailure and changes nothing.
      return next
    }

    case 'Elicitation':
      return enter(next, 'waiting', 'question')

    case 'Stop': {
      const busy = (event.background_tasks ?? []).some(
        (task) => task.status === 'running' && BUSY_TASK_TYPES.includes(task.type),
      )
      return proceed(dropAgent(next, ''), busy ? 'working' : 'done')
    }

    case 'SubagentStop':
      // Internal helper agents fire this after Stop. It only matters if the agent had a dialog.
      if (!next.openRequests.some((r) => r.agentId === agentId)) return next
      return proceed(dropAgent(next, agentId))

    case 'StopFailure':
      return enter(
        { ...next, openRequests: [], ...(event.error ? { errorType: event.error } : {}) },
        'error',
      )

    case 'SessionEnd': {
      const cleared = { ...next, openRequests: [] }
      const reason = event.reason ?? 'other'
      if (CONTINUING_END_REASONS.includes(reason)) return enter(cleared, 'idle')
      return enter({ ...cleared, endReason: reason }, 'ended')
    }

    default:
      return next
  }
}

/** OSC 7501: any blocked record wins, then any working one, else the main session's state. */
function reduceReport(status: SessionStatus, report: ProgramStatusReport): SessionStatus {
  const id = report.id ?? ''
  let records: Record<string, ProgramStatusReport>
  const full = Object.keys(status.records).length >= RECORD_LIMIT
  if (full && id !== '' && !Object.hasOwn(status.records, id)) return status
  if (report.state !== 'clear') {
    records = { ...status.records, [id]: report }
  } else {
    records = Object.fromEntries(
      Object.entries(status.records).filter(
        ([key]) => id !== '' && key !== id && !key.startsWith(`${id}/`),
      ),
    )
  }
  const next = { ...status, records, usesProgramStatus: true }

  const all = Object.values(records)
  const blocked = all.find((r) => r.state === 'blocked')
  if (blocked) return enter(next, 'waiting', blocked.kind ?? 'permission')
  if (all.some((r) => r.state === 'working')) return enter(next, 'working')
  const main = records['']?.state
  if (main === 'idle' || main === 'done' || main === 'error') return enter(next, main)
  return next
}

export function reduce(status: SessionStatus, signal: Signal): SessionStatus {
  if (status.phase === 'ended') return status
  if (signal.source === 'exit') return enter(status, 'ended')
  if (signal.source === 'programStatus') return reduceReport(status, signal.report)

  const next = reduceHook(status, signal.event)
  if (!status.usesProgramStatus || next.phase === 'ended') return next
  return enter(next, status.phase, status.waitingReason)
}
