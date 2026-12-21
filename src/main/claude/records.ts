/** What the main process keeps about each Claude session. */
import { randomUUID } from 'node:crypto'
import type { ResumeProblem } from '../../shared/claude'
import { t } from '../i18n'

export interface ClaudeSessionRecord {
  /** The key of the session, and what claude gets as its first `--session-id`. */
  readonly id: string
  readonly projectId: string
  title: string
  /** The folder claude works in. */
  folder: string
  /** What claude knows the conversation by: `id` at first, another one after `/clear`. */
  claudeSessionId: string
  /** Whether claude has had this conversation, so that the next start resumes it. */
  resume: boolean
  /**
   * Whether it is certain that nothing has ever been sent to the conversation (`unused.ts`), so
   * that a new one may take its place if it cannot be resumed. Saved with the session.
   */
  unused: boolean
  /** The terminal that claude was started in. Null before that. */
  terminalId: string | null
  /** What kept the latest start from continuing the conversation, as far as it is known. */
  problem: ResumeProblem | null
}

/** A session of an earlier run. */
export type EarlierSession = Pick<
  ClaudeSessionRecord,
  'id' | 'projectId' | 'title' | 'folder' | 'claudeSessionId'
> &
  Partial<Pick<ClaudeSessionRecord, 'unused'>>

export interface SessionRecords {
  /** A new session with the lowest default name that is free in its project. */
  add(session: Pick<ClaudeSessionRecord, 'projectId' | 'folder'>): ClaudeSessionRecord
  /** Puts a session of an earlier run back, to be resumed. False if its id is taken. */
  restore(session: EarlierSession): boolean
  get(id: string): ClaudeSessionRecord | undefined
  /** The sessions of a project, or all of them, in the order added. */
  list(projectId?: string): ClaudeSessionRecord[]
  remove(id: string): void
  removeProject(projectId: string): void
}

/** In the language at the time the session is made: the user can change the name, so it is kept as words. */
const defaultTitle = (number: number): string =>
  t('claude.main.sessionTitle', { number: String(number) })

export function createSessionRecords(newId: () => string = randomUUID): SessionRecords {
  const records = new Map<string, ClaudeSessionRecord>()

  const list = (projectId?: string): ClaudeSessionRecord[] =>
    [...records.values()].filter(
      (record) => projectId === undefined || record.projectId === projectId,
    )

  function freeTitle(projectId: string): string {
    const taken = new Set(list(projectId).map((record) => record.title))
    let number = 1
    while (taken.has(defaultTitle(number))) number++
    return defaultTitle(number)
  }

  return {
    add({ projectId, folder }) {
      const id = newId()
      const record: ClaudeSessionRecord = {
        id,
        projectId,
        folder,
        title: freeTitle(projectId),
        claudeSessionId: id,
        resume: false,
        unused: false,
        terminalId: null,
        problem: null,
      }
      records.set(id, record)
      return record
    },
    restore(session) {
      if (records.has(session.id)) return false
      records.set(session.id, {
        ...session,
        unused: session.unused ?? false,
        resume: true,
        terminalId: null,
        problem: null,
      })
      return true
    },
    get: (id) => records.get(id),
    list,
    remove: (id) => void records.delete(id),
    removeProject(projectId) {
      for (const { id } of list(projectId)) records.delete(id)
    },
  }
}
