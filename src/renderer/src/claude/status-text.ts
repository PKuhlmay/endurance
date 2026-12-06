/** How the UI names the status of a Claude session. */
import type { ClaudePhase, ClaudeStatus, ClaudeWaitingReason } from '../../../shared/claude-status'

const phases: Record<ClaudePhase, string> = {
  starting: 'startet',
  idle: 'bereit',
  working: 'arbeitet',
  waiting: 'wartet auf dich',
  done: 'fertig',
  error: 'Fehler',
  ended: 'beendet',
}

const reasons: Record<ClaudeWaitingReason, string> = {
  permission: 'Erlaubnis',
  question: 'Rückfrage',
  plan: 'Plan prüfen',
  auth: 'Anmeldung',
}

export function claudeStatusText({ phase, waitingReason }: ClaudeStatus): string {
  return waitingReason === null ? phases[phase] : `${phases[phase]} (${reasons[waitingReason]})`
}
