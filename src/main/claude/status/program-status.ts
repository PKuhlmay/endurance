/**
 * OSC 7501, the Program Status Protocol: claude reports its own state to its terminal. Whatever
 * is in a terminal can send this, so nothing of it is trusted.
 */

export type ProgramState = 'idle' | 'working' | 'blocked' | 'done' | 'error' | 'clear'
export type BlockedKind = 'permission' | 'question' | 'auth'

/** One OSC 7501 report. `id` is absent for the main session and set for subagent records. */
export interface ProgramStatusReport {
  state: ProgramState
  id?: string
  kind?: BlockedKind
  message?: string
}

const states: readonly string[] = ['idle', 'working', 'blocked', 'done', 'error', 'clear']
const kinds: readonly string[] = ['permission', 'question', 'auth']
const recordId = /^[\x21-\x7e]{1,200}$/
const messageLimit = 500

const isState = (value: string): value is ProgramState => states.includes(value)
const isKind = (value: string): value is BlockedKind => kinds.includes(value)

/** A base64 message as one clean line. */
function decodeMessage(encoded: string): string {
  return Buffer.from(encoded, 'base64')
    .toString('utf8')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
    .slice(0, messageLimit)
}

/** Parses the part after `7501;`, such as `state=blocked:kind=permission:msg=<base64>`. */
export function parseProgramStatus(data: string): ProgramStatusReport | null {
  const pairs = new Map<string, string>()
  for (const pair of data.split(':')) {
    const separator = pair.indexOf('=')
    if (separator > 0) pairs.set(pair.slice(0, separator), pair.slice(separator + 1))
  }

  const state = pairs.get('state') ?? ''
  if (!isState(state)) return null

  const report: ProgramStatusReport = { state }
  const id = pairs.get('id')
  // Not read as the main session's: a broken id must not change what that one shows.
  if (id && !recordId.test(id)) return null
  if (id) report.id = id
  const kind = pairs.get('kind') ?? ''
  if (isKind(kind)) report.kind = kind
  const message = decodeMessage(pairs.get('msg') ?? '')
  if (message) report.message = message
  return report
}
