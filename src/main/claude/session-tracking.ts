import type { UseWatch } from './unused'

/**
 * What the Claude service notes about a session besides its record, by the session's id. None
 * of it may outlive the session: `forget` is called when the session is closed or its project is.
 */
export interface SessionTracking {
  /** What watches the latest claude of a session for being sent anything. */
  readonly uses: Map<string, UseWatch>
  /** When the latest claude that was started for a session has ended. */
  readonly endings: Map<string, Promise<void>>
  /** The sessions whose claude has shown, since its start, that it is up. */
  readonly cameUp: Set<string>
  /** The sessions that have got a new conversation without the user being asked. */
  readonly replaced: Set<string>
  /** Drops everything noted about this session. */
  forget(sessionId: string): void
  /** How many notes there are, for a test. */
  size(): number
}

export function createSessionTracking(): SessionTracking {
  const uses = new Map<string, UseWatch>()
  const endings = new Map<string, Promise<void>>()
  const cameUp = new Set<string>()
  const replaced = new Set<string>()
  return {
    uses,
    endings,
    cameUp,
    replaced,
    forget(sessionId) {
      uses.delete(sessionId)
      endings.delete(sessionId)
      cameUp.delete(sessionId)
      replaced.delete(sessionId)
    },
    size: () => uses.size + endings.size + cameUp.size + replaced.size,
  }
}
