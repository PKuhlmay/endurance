/**
 * Whether it is certain that nothing has ever been sent to the conversation of a session. claude
 * keeps nothing of such a one and refuses to resume it, and only then may a new one take its
 * place without asking.
 *
 * That no prompt has been heard of proves nothing where none could have been heard of. So each
 * run of claude has to prove it: its hooks must be seen to arrive, from its `SessionStart` to
 * its `SessionEnd`. A resume that is refused starts no session and only has the end to show.
 * Whatever speaks of anything more takes it away for good, in whatever order the hooks and the
 * reports of the terminal arrive.
 */
import type { HookEvent } from './status/hook-event'
import type { ProgramState, ProgramStatusReport } from './status/program-status'

/** What claude also reports while it has been sent nothing, as at the folder-trust dialog. */
const quietStates: readonly ProgramState[] = ['idle', 'blocked', 'clear']

/** `SessionEnd` reasons after which claude goes on with another conversation. */
const switchReasons: readonly string[] = ['clear', 'resume']

/** Watches one run of claude. */
export interface UseWatch {
  hook(event: HookEvent): void
  report(report: ProgramStatusReport): void
  /**
   * To ask once claude has ended: whether the conversation certainly has nothing in it.
   * `before` is whether that was certain when a resume began.
   */
  unusedAfter(before: boolean): boolean
}

/** `onUse` is told of everything that may mean that something has been sent. */
export function watchUse(conversationId: string, resumes: boolean, onUse: () => void): UseWatch {
  let used = false
  let startHeard = false
  let endHeard = false

  function use(): void {
    used = true
    onUse()
  }

  return {
    hook(event) {
      const own = event.session_id === conversationId
      switch (event.hook_event_name) {
        case 'SessionStart':
          // A resume that starts a session has found something to resume.
          if (!resumes && own && event.source === 'startup') startHeard = true
          else use()
          return
        case 'SessionEnd':
          // Not tied to the id on a resume: a refused one has not taken that on.
          if ((resumes || own) && !switchReasons.includes(event.reason ?? '')) endHeard = true
          else use()
          return
        case 'Notification':
          // That claude has been waiting for a prompt says that there has been none.
          if (resumes || event.notification_type !== 'idle_prompt') use()
          return
        default:
          use()
      }
    },
    report({ state }) {
      // A refused resume reports nothing at all.
      if (resumes || !quietStates.includes(state)) use()
    },
    unusedAfter: (before) => !used && endHeard && (resumes ? before : startHeard),
  }
}
