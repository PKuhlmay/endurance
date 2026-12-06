/** The subset of a hook payload that the state mapping reads. Field names are Claude Code's. */
export interface HookEvent {
  hook_event_name: string
  session_id: string
  /** Present when the hook fires inside a subagent (or an internal helper agent). */
  agent_id?: string
  tool_name?: string
  tool_input?: unknown
  /** SessionStart: startup | resume | clear | compact | fork */
  source?: string
  /** SessionEnd */
  reason?: string
  /** Notification */
  notification_type?: string
  /** StopFailure: error type. PostToolUseFailure: error text. */
  error?: string
  /** PostToolUseFailure */
  is_interrupt?: boolean
  /** Stop and SubagentStop */
  background_tasks?: { type: string; status: string }[]
}

/** Names and ids are short; what is longer is not one. */
const textLimit = 200

const textFields = [
  'agent_id',
  'tool_name',
  'source',
  'reason',
  'notification_type',
  'error',
] as const

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= textLimit

/**
 * Reads a payload of unknown origin. Null if it is no hook event. Only fields of the expected
 * type are taken over, so the mapping can rely on them.
 */
export function parseHookEvent(payload: unknown): HookEvent | null {
  if (!isObject(payload)) return null
  const { hook_event_name, session_id, background_tasks } = payload
  if (!isText(hook_event_name) || !isText(session_id)) return null

  const event: HookEvent = { hook_event_name, session_id }
  for (const field of textFields) {
    const value = payload[field]
    if (isText(value)) event[field] = value
  }
  if (payload.tool_input !== undefined) event.tool_input = payload.tool_input
  if (payload.is_interrupt === true) event.is_interrupt = true
  if (Array.isArray(background_tasks)) {
    event.background_tasks = background_tasks.flatMap((task: unknown) =>
      isObject(task) && isText(task.type) && isText(task.status)
        ? [{ type: task.type, status: task.status }]
        : [],
    )
  }
  return event
}
