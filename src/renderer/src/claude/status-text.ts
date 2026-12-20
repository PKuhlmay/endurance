/** How the UI names the status of a Claude session. */
import type { ClaudePhase, ClaudeStatus, ClaudeWaitingReason } from '../../../shared/claude-status'
import { t } from '../i18n'

const phases = {
  starting: () => t('claude.phase.starting'),
  idle: () => t('claude.phase.idle'),
  working: () => t('claude.phase.working'),
  waiting: () => t('claude.phase.waiting'),
  done: () => t('claude.phase.done'),
  error: () => t('claude.phase.error'),
  ended: () => t('claude.phase.ended'),
} satisfies Record<ClaudePhase, () => string>

const reasons = {
  permission: () => t('claude.reason.permission'),
  question: () => t('claude.reason.question'),
  plan: () => t('claude.reason.plan'),
  auth: () => t('claude.reason.auth'),
} satisfies Record<ClaudeWaitingReason, () => string>

export function claudeStatusText({ phase, waitingReason }: ClaudeStatus): string {
  return waitingReason === null
    ? phases[phase]()
    : t('claude.phase.withReason', { phase: phases[phase](), reason: reasons[waitingReason]() })
}
