/*
 * The status of a Claude session. The main process detects it from what claude reports to its
 * terminal (OSC 7501, the primary signal) and from its hooks, and tells every change.
 */

export type ClaudePhase =
  /** Nothing has been reported yet. */
  | 'starting'
  /** New, interrupted or denied: claude waits for a prompt. */
  | 'idle'
  | 'working'
  /** A dialog needs the user, see `waitingReason`. */
  | 'waiting'
  | 'done'
  | 'error'
  /** claude has ended, or its session is gone. Nothing follows. */
  | 'ended'

export type ClaudeWaitingReason = 'permission' | 'question' | 'plan' | 'auth'

export interface ClaudeStatus {
  phase: ClaudePhase
  /** Set exactly while the phase is `waiting`. */
  waitingReason: ClaudeWaitingReason | null
  /**
   * Only with the phase `error`: what kind, in Claude Code's words (such as `rate_limit`). It
   * comes from a hook, so it can arrive after the phase, or not at all.
   */
  errorType: string | null
}

export const initialClaudeStatus: Readonly<ClaudeStatus> = {
  phase: 'starting',
  waitingReason: null,
  errorType: null,
}

/** One change of the status of one session. `previous` and `current` always differ. */
export interface ClaudeStatusChange {
  sessionId: string
  projectId: string
  previous: ClaudeStatus
  current: ClaudeStatus
}

/** The terminal's number of the Program Status Protocol. */
export const programStatusOsc = 7501

/** What a terminal answers to the query `ESC ] 7501 ; ?`. Only then does claude send reports. */
export const programStatusReply = '\x1b]7501;?\x1b\\'

/**
 * The longest report that goes to the main process, in UTF-16 units. A longer one is cut off;
 * what claude puts at the end is the message.
 */
export const programStatusLimit = 16 * 1024
