/**
 * What it takes to continue Claude sessions after a restart: what of them is saved with each
 * project, which one is in front, and whether one can still run where it did.
 */
import { realpath, stat } from 'node:fs/promises'
import { stateLimits } from '../../shared/state'
import type { SessionStore } from '../state/session'
import type { SessionRecords } from './records'

/**
 * Whether claude can run here: a folder, and the very one that was meant, not wherever a link
 * that has taken its place leads to. It need not be inside of a project. Nothing may ever run
 * somewhere else instead.
 */
export async function isSessionFolder(folder: string): Promise<boolean> {
  try {
    return (await realpath(folder)) === folder && (await stat(folder)).isDirectory()
  } catch {
    return false
  }
}

export interface SessionKeeping {
  /** Something that is saved has changed. `atOnce` for what must not wait to be written. */
  changed(atOnce?: boolean): void
  /** This session is the one of its project that is in front. */
  activate(sessionId: string): void
  /** The one in front, if the project still has it. */
  activeOf(projectId: string): string | null
}

/**
 * Has the records saved with their projects, and puts those of the last run back when the
 * state reopens a project. `onRestored` is told each session that came back.
 */
export function createSessionKeeping(
  records: SessionRecords,
  keep: SessionStore['keepClaudeSessions'],
  onRestored: (sessionId: string, projectId: string) => void,
): SessionKeeping {
  /** By project id. */
  const active = new Map<string, string>()

  function activeOf(projectId: string): string | null {
    const id = active.get(projectId)
    return id !== undefined && records.get(id)?.projectId === projectId ? id : null
  }

  const changed = keep({
    savedOf(projectId) {
      const sessions = records
        .list(projectId)
        .slice(0, stateLimits.claudeSessions)
        .map(({ id, claudeSessionId, title, folder, unused }) => ({
          id,
          claudeSessionId,
          title,
          folder,
          ...(unused ? { unused } : {}),
        }))
      if (sessions.length === 0) return undefined
      const front = activeOf(projectId)
      return {
        sessions,
        activeSession: sessions.some((each) => each.id === front) ? front : null,
      }
    },
    restore(projectId, saved) {
      for (const session of saved.sessions) {
        if (records.restore({ ...session, projectId })) onRestored(session.id, projectId)
      }
      if (saved.activeSession !== null) active.set(projectId, saved.activeSession)
    },
  })

  return {
    changed,
    activate(sessionId) {
      const record = records.get(sessionId)
      if (!record) return
      active.set(record.projectId, sessionId)
      changed()
    },
    activeOf,
  }
}
