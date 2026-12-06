// Payload shapes recorded from Claude Code 2.1.332, reduced to the fields the mapping reads.
// Paths, ids and texts are replaced with placeholders.
import type { HookEvent } from '../../src/main/claude/status/hook-event'

export const SESSION_ID = '00000000-0000-4000-8000-000000000001'

export const hook = (name: string, fields: Partial<HookEvent> = {}): HookEvent => ({
  hook_event_name: name,
  session_id: SESSION_ID,
  ...fields,
})

const bash = (command: string) => ({
  tool_name: 'Bash',
  tool_input: { command, description: 'Example command' },
})

const question = { questions: [{ question: 'Tea or coffee?', options: [] }] }

export const sessionStart = (source = 'startup') => hook('SessionStart', { source })
export const prompt = () => hook('UserPromptSubmit')
export const preTool = (command: string, agent?: string) =>
  hook('PreToolUse', { ...bash(command), ...(agent ? { agent_id: agent } : {}) })
export const permission = (command: string, agent?: string) =>
  hook('PermissionRequest', { ...bash(command), ...(agent ? { agent_id: agent } : {}) })
export const postTool = (command: string, agent?: string) =>
  hook('PostToolUse', { ...bash(command), ...(agent ? { agent_id: agent } : {}) })
export const postToolBatch = (agent?: string) =>
  hook('PostToolBatch', agent ? { agent_id: agent } : {})

export const askPermission = () =>
  hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: question })
// The answered call carries extra keys in tool_input.
export const askAnswered = () =>
  hook('PostToolUse', {
    tool_name: 'AskUserQuestion',
    tool_input: { ...question, answers: { 'Tea or coffee?': 'Tea' }, annotations: {} },
  })

export const notification = (type: string) => hook('Notification', { notification_type: type })
export const stop = (backgroundTasks: { type: string; status: string }[] = []) =>
  hook('Stop', { background_tasks: backgroundTasks })
export const stopFailure = (error: string) => hook('StopFailure', { error })
export const subagentStop = (agent: string) =>
  hook('SubagentStop', { agent_id: agent, background_tasks: [] })
export const sessionEnd = (reason: string) => hook('SessionEnd', { reason })
