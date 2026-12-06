/** The status of every Claude session, and the one place that tells about changes. */
import type { ClaudeStatus, ClaudeStatusChange } from '../../../shared/claude-status'
import { INITIAL_STATUS, reduce, type SessionStatus, type Signal } from './state'

export interface ClaudeSessionStatus {
  sessionId: string
  projectId: string
  /**
   * The `session_id` of the latest hook, which claude may change (a fork gets a new one). Null
   * before the first hook, or if it is no UUID. Changes of it are not told.
   */
  claudeSessionId: string | null
  status: ClaudeStatus
}

/** What other parts of the main process may use. */
export interface ClaudeStatusSource {
  get(sessionId: string): ClaudeSessionStatus | undefined
  list(): ClaudeSessionStatus[]
  /** Every change from now on, in order. Returns the way to unsubscribe. */
  onChange(listener: (change: ClaudeStatusChange) => void): () => void
}

export interface ClaudeStatusStore extends ClaudeStatusSource {
  add(sessionId: string, projectId: string): void
  /** Ignored for a session there is none of. */
  signal(sessionId: string, signal: Signal): void
  /** The session is over: tells that it has ended, if it had not, and forgets it. */
  remove(sessionId: string): void
  removeProject(projectId: string): void
  clear(): void
}

/** What claude can be asked to resume; a hook could say anything. */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Claude's error types are plain words, such as `server_error`. */
const errorWord = /^[a-z0-9_.-]{1,64}$/i

/** The part of the mapping's state that is told to others. */
function visible({ phase, waitingReason, errorType }: SessionStatus): ClaudeStatus {
  const word = errorType !== undefined && errorWord.test(errorType) ? errorType : null
  return {
    phase,
    waitingReason: phase === 'waiting' ? (waitingReason ?? 'permission') : null,
    errorType: phase === 'error' ? word : null,
  }
}

const isSame = (a: ClaudeStatus, b: ClaudeStatus): boolean =>
  a.phase === b.phase && a.waitingReason === b.waitingReason && a.errorType === b.errorType

interface Entry {
  readonly projectId: string
  state: SessionStatus
}

export function createStatusStore(): ClaudeStatusStore {
  const entries = new Map<string, Entry>()
  const listeners = new Set<(change: ClaudeStatusChange) => void>()

  function tell(change: ClaudeStatusChange): void {
    for (const listener of listeners) {
      try {
        listener(change)
      } catch (error) {
        console.error(error)
      }
    }
  }

  function apply(sessionId: string, entry: Entry, signal: Signal): void {
    const previous = visible(entry.state)
    entry.state = reduce(entry.state, signal)
    const current = visible(entry.state)
    if (isSame(previous, current)) return
    tell({ sessionId, projectId: entry.projectId, previous, current })
  }

  function remove(sessionId: string): void {
    const entry = entries.get(sessionId)
    if (!entry) return
    // Gone before anyone hears of it, so that a listener finds it no more. The mapping takes
    // the exit as the end, whatever came before.
    entries.delete(sessionId)
    apply(sessionId, entry, { source: 'exit' })
  }

  const describe = ([sessionId, entry]: [string, Entry]): ClaudeSessionStatus => ({
    sessionId,
    projectId: entry.projectId,
    claudeSessionId: uuid.test(entry.state.claudeSessionId ?? '')
      ? (entry.state.claudeSessionId ?? null)
      : null,
    status: visible(entry.state),
  })

  return {
    get(sessionId) {
      const entry = entries.get(sessionId)
      return entry && describe([sessionId, entry])
    },
    list: () => [...entries].map(describe),
    onChange(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    add(sessionId, projectId) {
      entries.set(sessionId, { projectId, state: INITIAL_STATUS })
    },
    signal(sessionId, signal) {
      const entry = entries.get(sessionId)
      if (entry) apply(sessionId, entry, signal)
    },
    remove,
    removeProject(projectId) {
      for (const [sessionId, entry] of [...entries]) {
        if (entry.projectId === projectId) remove(sessionId)
      }
    },
    clear() {
      for (const sessionId of [...entries.keys()]) remove(sessionId)
    },
  }
}
