/**
 * Where the two signals of a session come together: the OSC 7501 reports of its terminal, which
 * the UI passes on, and its hooks. All of it is untrusted, and at worst a status is wrong.
 */
import { claudeChannels } from '../../../shared/claude'
import { programStatusLimit } from '../../../shared/claude-status'
import type { MainContext } from '../../domain'
import type { PtySession } from '../../terminal'
import { isTerminalId } from '../../terminal/host'
import { parseHookEvent, type HookEvent } from './hook-event'
import type { HookService, SessionHooks } from './hook-service'
import { parseProgramStatus, type ProgramStatusReport } from './program-status'
import { createStatusStore, type ClaudeStatusStore } from './store'

/** What goes with one start of claude. */
export interface SessionStart {
  /** For `claude --settings`. Null if the hooks cannot be set up: claude then runs without. */
  settingsFile: string | null
  /** claude runs: its end is the end of the session. To call right after the start. */
  started(session: Pick<PtySession, 'onExit'>): void
  /** claude has not been started. */
  failed(): void
}

export interface SessionStatusTracking {
  readonly store: ClaudeStatusStore
  /**
   * The session is about to start over: so does its status, and nothing that its claude of
   * before still reports counts any more.
   */
  reset(sessionId: string, projectId: string): void
  /**
   * Sets up what a session that is about to start reports through. `heard` gets every hook of
   * this start, also once nothing of it counts for the status any more. Never rejects.
   */
  prepare(sessionId: string, heard: (event: HookEvent) => void): Promise<SessionStart>
}

const isReport = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= programStatusLimit

export function createSessionStatus(
  { ipc, send }: Pick<MainContext, 'ipc' | 'send'>,
  hooks: HookService,
  /** The id that claude has the conversation under, as told by each hook that can know it. */
  onClaudeSessionId: (sessionId: string, claudeSessionId: string) => void,
  /** Every OSC 7501 report that can be read. */
  onReport: (sessionId: string, report: ProgramStatusReport) => void,
): SessionStatusTracking {
  const store = createStatusStore()
  /** By session: its latest start. */
  const runs = new Map<string, symbol>()
  store.onChange((change) => send(claudeChannels.statusChanged, change))

  // A session is named by a UUID, as a terminal is.
  ipc.on(claudeChannels.reportProgramStatus, [isTerminalId, isReport], (sessionId, data) => {
    const report = parseProgramStatus(data)
    if (!report) return
    onReport(sessionId, report)
    store.signal(sessionId, { source: 'programStatus', report })
  })

  const onHook = (sessionId: string, event: HookEvent): void => {
    store.signal(sessionId, { source: 'hook', event })
    // `SessionEnd` names what is over: after `/clear` that is not what there is to resume.
    if (event.hook_event_name === 'SessionEnd') return
    const claudeSessionId = store.get(sessionId)?.claudeSessionId
    if (claudeSessionId) onClaudeSessionId(sessionId, claudeSessionId)
  }

  return {
    store,
    reset(sessionId, projectId) {
      runs.delete(sessionId)
      store.remove(sessionId)
      store.add(sessionId, projectId)
    },
    async prepare(sessionId, heard) {
      const run = Symbol()
      runs.set(sessionId, run)
      const isLatest = (): boolean => runs.get(sessionId) === run
      let own: SessionHooks | null = null
      try {
        own = await hooks.open((payload) => {
          const event = parseHookEvent(payload)
          if (!event) return
          heard(event)
          if (isLatest()) onHook(sessionId, event)
        })
      } catch (error) {
        console.error(error)
      }
      return {
        settingsFile: own?.settingsFile ?? null,
        started(session) {
          // Not before: claude runs its SessionEnd hooks while it ends.
          session.onExit(() => {
            own?.release()
            if (isLatest()) store.signal(sessionId, { source: 'exit' })
          })
        },
        failed: () => own?.release(),
      }
    },
  }
}
