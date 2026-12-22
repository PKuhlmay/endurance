/** The Claude sessions behind the bridge: IPC, their records and cleanup per project. */
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import {
  claudeChannels,
  cleanSessionTitle,
  restartModes,
  type CopyNotice,
  type CreatedClaudeSession,
  type CreatedCopySession,
  type KeptClaudeSessions,
  type OpenedCopy,
  type ProjectCopies,
  type RestartMode,
} from '../../shared/claude'
import { message } from '../../shared/i18n'
import type { StartedTerminal } from '../../shared/terminal'
import type { MainContext } from '../domain'
import type { SessionStore } from '../state/session'
import type { UserEnvironment } from '../environment'
import { isTerminalId, isTerminalSize, type TerminalHost } from '../terminal/host'
import { createCopyRemoval, type CopyRemovalActions } from './copy-removal'
import { claudeProgram, findClaude } from './program'
import { createSessionRecords, type ClaudeSessionRecord } from './records'
import { createSessionKeeping, isSessionFolder } from './resume'
import { createSessionTracking, type SessionTracking } from './session-tracking'
import type { HookService } from './status/hook-service'
import { createSessionStatus, type SessionStart } from './status/session-status'
import type { ClaudeStatusSource } from './status/store'
import { watchUse, type UseWatch } from './unused'
import { copyInfoOf, createCopy, mergeOf, readCopy } from './worktree'

export interface ClaudeHandlerOptions {
  terminals: Pick<TerminalHost, 'start' | 'close'>
  /** Has the sessions saved with their projects: `keepClaudeSessions` of the state. */
  keep: SessionStore['keepClaudeSessions']
  environment: () => Promise<UserEnvironment>
  /** Reads the user's profile again, to find a claude that was installed meanwhile. */
  refreshEnvironment: () => Promise<UserEnvironment>
  hooks: HookService
  /** What it takes to remove the copy of a session: the question and the Trash. */
  removal: CopyRemovalActions
  /** What is noted about the sessions besides their records; a test passes its own to look in. */
  tracking?: SessionTracking
}

export interface ClaudeService {
  /** The status of each session, from `create` until it goes. */
  readonly status: ClaudeStatusSource
  /** The name of a session as it is now. Undefined for a session that is gone. */
  titleOf(sessionId: string): string | undefined
  /**
   * The page that showed the sessions is gone, and their terminals go with it. The sessions
   * stay, for the next page to continue; their status starts over.
   */
  pageGone(): void
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isRestartMode = (value: unknown): value is RestartMode =>
  restartModes.some((mode) => mode === value)
// Far more than a name needs; what is kept is shorter.
const isTitle = (value: unknown): value is string => isString(value) && value.length <= 1000
// Sessions and terminals are both named by a UUID.
const isSessionId = isTerminalId

export function registerClaudeHandlers(
  { ipc, send, projects }: Pick<MainContext, 'ipc' | 'send' | 'projects'>,
  {
    terminals,
    keep,
    environment,
    refreshEnvironment,
    hooks,
    removal,
    tracking = createSessionTracking(),
  }: ClaudeHandlerOptions,
): ClaudeService {
  const records = createSessionRecords()
  const { uses, endings, cameUp, replaced } = tracking
  const status = createSessionStatus(
    { ipc, send },
    hooks,
    (sessionId, claudeSessionId) => {
      const record = records.get(sessionId)
      if (!record || record.claudeSessionId === claudeSessionId) return
      record.claudeSessionId = claudeSessionId
      keeping.changed()
    },
    (sessionId, report) => uses.get(sessionId)?.report(report),
  )
  const keeping = createSessionKeeping(records, keep, (sessionId, projectId) =>
    status.store.add(sessionId, projectId),
  )
  /** Counts the pages: a session asked for by an earlier one must not appear in this one. */
  let page = 0

  /** The terminals in which claude runs or is about to. */
  const live = new Set<string>()
  status.store.onChange(({ sessionId, current }) => {
    // A claude that refuses to resume only gets as far as its SessionEnd hook.
    if (current.phase !== 'starting' && current.phase !== 'ended') cameUp.add(sessionId)
  })

  function noteUse(record: ClaudeSessionRecord): void {
    if (!record.unused) return
    record.unused = false
    // At once: after a crash, the file must not still call it unused.
    keeping.changed(true)
  }

  /** Only once claude is gone can it be said, and saved, that it has been sent nothing. */
  function noteEnd(record: ClaudeSessionRecord, use: UseWatch): void {
    const unused = use.unusedAfter(record.unused)
    if (unused === record.unused) return
    record.unused = unused
    keeping.changed()
  }

  const openProject = (projectId: string) => {
    const project = projects.list().find((each) => each.id === projectId)
    if (!project) throw new Error(`Project is not open: ${projectId}`)
    return project
  }

  function sessionOf(sessionId: string): ClaudeSessionRecord {
    const record = records.get(sessionId)
    if (!record) throw new Error(`No such Claude session: ${sessionId}`)
    return record
  }

  /** The reading of the profile that goes on now because claude was missing. */
  let refreshing: Promise<UserEnvironment> | null = null

  const isInstalled = async (read: () => Promise<UserEnvironment>): Promise<boolean> =>
    (await findClaude((await read()).env.PATH)) !== null

  /** Sets up a session of the project that is to work in `folder`. */
  function addSession(projectId: string, folder: string): CreatedClaudeSession {
    const { id, title } = records.add({ projectId, folder })
    status.store.add(id, projectId)
    keeping.activate(id)
    return { status: 'created', session: { id, title } }
  }

  /**
   * Whether claude is there, as far as the user's PATH tells. If it is not, the profile is
   * read again, to find a claude that was installed meanwhile.
   */
  const isAvailable = async (): Promise<boolean> => {
    if (await isInstalled(environment)) return true
    // The login shell takes up to a second or two: sessions that ask at the same time, at the
    // start of the app for example, share one (IDE-187). A later attempt reads again, however
    // soon it comes: the user may just have installed claude.
    refreshing ??= refreshEnvironment().finally(() => (refreshing = null))
    const fresh = refreshing
    return isInstalled(() => fresh)
  }

  ipc.handle(claudeChannels.create, [isString], async (projectId): Promise<CreatedClaudeSession> => {
    openProject(projectId)
    const asking = page
    if (!(await isAvailable())) return { status: 'not-installed' }
    // Again: it may have closed while the environment was read.
    const project = openProject(projectId)
    if (asking !== page) throw new Error('The page that asked is gone')
    return addSession(projectId, project.root)
  })

  ipc.handle(
    claudeChannels.createInCopy,
    [isString, isTitle],
    async (projectId, name): Promise<CreatedCopySession> => {
      openProject(projectId)
      const asking = page
      // Before anything is made for it.
      if (!(await isAvailable())) return { status: 'not-installed' }
      const { root } = openProject(projectId)
      const copy = await createCopy(root, name, (await environment()).env)
      if (copy.status === 'failed') return copy
      try {
        openProject(projectId)
        if (asking !== page) throw new Error('The page that asked is gone')
      } catch (error) {
        // Nobody has seen the copy, let alone worked in it.
        // Whatever it throws must not hide why the session was not made.
        await copy.discard().catch((discardError: unknown) => console.error(discardError))
        throw error
      }
      // A real path, as a session's folder has to be.
      return addSession(projectId, copy.folder)
    },
  )

  ipc.handle(
    claudeChannels.start,
    [isSessionId, isTerminalId, isTerminalSize],
    async (sessionId, terminalId, size): Promise<StartedTerminal> => {
      const record = sessionOf(sessionId)
      // One claude per session; claude also refuses a --session-id that has been used.
      if (record.terminalId !== null) throw new Error('The session has been started already')
      record.terminalId = terminalId
      record.problem = null
      cameUp.delete(record.id)
      live.add(terminalId)
      // Not any more once the page is gone, where the next one may have started the session
      // again, or the session is closed.
      const isCurrent = (): boolean => record.terminalId === terminalId && records.get(record.id) === record
      const assertCurrent = (): void => {
        if (!isCurrent()) throw new Error('The page that asked is gone')
      }
      // Registered at once, not once claude runs: a start of the next page must wait for the end
      // of this one even if it comes while this one is still being set up (IDE-150).
      const earlier = endings.get(record.id)
      let settleNow = (): void => {}
      endings.set(
        record.id,
        new Promise<void>((resolve) => (settleNow = resolve)),
      )
      // Never before the earlier claude has ended: a start that fails at once (the environment
      // cannot be read) must not let the next one run beside it.
      const settle = (): void => void Promise.resolve(earlier).then(settleNow)
      let reporting: SessionStart | undefined
      let use: UseWatch | undefined
      let resumes = false
      try {
        const session = await terminals.start(
          { projectId: record.projectId, id: terminalId, size },
          async (user) => {
            // A claude of before, whose page is gone, may still be saving the conversation.
            await earlier
            const there = await isSessionFolder(record.folder)
            assertCurrent()
            if (!there) {
              record.problem = { kind: 'folder-gone', folder: record.folder }
              throw new Error(`The folder of the session is gone: ${record.folder}`)
            }
            const file = await findClaude(user.env.PATH)
            if (file === null) throw new Error('claude is not installed')
            assertCurrent()
            reporting = await status.prepare(record.id, (event) => use?.hook(event))
            // The page may have gone, or the session been closed, while the hooks were set up.
            assertCurrent()
            resumes = record.resume
            use = watchUse(record.claudeSessionId, resumes, () => noteUse(record))
            uses.set(record.id, use)
            return claudeProgram(file, record, reporting.settingsFile)
          },
        )
        // Right after the start, so that its end cannot be missed.
        reporting?.started(session)
        record.resume = true
        session.onExit(({ exitCode }) => {
          live.delete(terminalId)
          if (use) noteEnd(record, use)
          if (exitCode !== 0 && isCurrent() && !cameUp.has(record.id)) {
            if (resumes) record.problem = { kind: record.unused ? 'unused' : 'not-resumed' }
            // Nobody has asked for that new conversation: its failure is not left at that.
            else if (replaced.has(record.id)) record.problem = { kind: 'not-resumed' }
          }
          settle()
        })
      } catch (error) {
        reporting?.failed()
        live.delete(terminalId)
        if (isCurrent()) record.terminalId = null
        settle()
        throw error
      }
      return { title: 'Claude' }
    },
  )

  ipc.handle(claudeChannels.rename, [isSessionId, isTitle], (sessionId, title) => {
    const record = sessionOf(sessionId)
    record.title = cleanSessionTitle(title) || record.title
    keeping.changed()
    return record.title
  })

  const copyRemoval = createCopyRemoval({
    ...removal,
    environment: async () => (await environment()).env,
    projects: () => projects.list(),
    sessions: () => records.list(),
    ended: async (sessionId) => void (await endings.get(sessionId)),
    notify: (projectId, text) =>
      send(claudeChannels.copyNotice, { projectId, message: text } satisfies CopyNotice),
  })

  ipc.handle(claudeChannels.close, [isSessionId], async (sessionId) => {
    const terminalId = records.get(sessionId)?.terminalId
    // The terminal asks if claude still runs.
    if (terminalId && !(await terminals.close(terminalId))) return false
    const record = records.get(sessionId)
    records.remove(sessionId)
    status.store.remove(sessionId)
    keeping.changed()
    // Last: the session is closed, whatever the user says about its copy.
    try {
      if (record) await copyRemoval.sessionClosed(record)
    } finally {
      // After the removal, which waits for the end of the claude that ran here.
      tracking.forget(sessionId)
    }
    return true
  })

  ipc.handle(claudeChannels.list, [isString], (projectId): KeptClaudeSessions => {
    const sessions = records.list(projectId).map(({ id, title }) => ({ id, title }))
    return { sessions, activeId: keeping.activeOf(projectId) ?? sessions[0]?.id ?? null }
  })
  ipc.on(claudeChannels.activate, [isSessionId], (sessionId) => keeping.activate(sessionId))
  ipc.handle(
    claudeChannels.problem,
    [isSessionId],
    (sessionId) => records.get(sessionId)?.problem ?? null,
  )

  ipc.handle(claudeChannels.restart, [isSessionId, isRestartMode], (sessionId, mode) => {
    const record = sessionOf(sessionId)
    if (record.terminalId !== null && live.has(record.terminalId)) {
      throw new Error('claude still runs in this session')
    }
    if (record.problem?.kind === 'unused') replaced.add(record.id)
    // The only way to another folder, and only because the user asked for it.
    if (mode === 'fresh-in-project') record.folder = openProject(record.projectId).root
    if (mode !== 'resume') {
      // A new id: claude refuses a --session-id that it has had.
      record.claudeSessionId = randomUUID()
      record.resume = false
      record.unused = false
    }
    record.terminalId = null
    record.problem = null
    status.reset(record.id, record.projectId)
    keeping.changed()
  })

  ipc.handle(claudeChannels.copies, [isString], async (projectId): Promise<ProjectCopies> => {
    const { root } = openProject(projectId)
    const own = await readCopy(root)
    const env = (await environment()).env
    const elsewhere = await Promise.all(
      records
        .list(projectId)
        .filter((record) => record.folder !== root)
        .map(async ({ id, folder }) => {
          const copy = await readCopy(folder)
          if (copy?.repository !== root) return null
          return [id, { ...copyInfoOf(copy), merge: await mergeOf(copy, env) }] as const
        }),
    )
    return {
      own: own ? { ...copyInfoOf(own), source: basename(own.repository) } : null,
      sessions: Object.fromEntries(elsewhere.filter((each) => each !== null)),
    }
  })

  ipc.handle(claudeChannels.openCopy, [isSessionId], async (sessionId): Promise<OpenedCopy> => {
    const record = sessionOf(sessionId)
    const { root } = openProject(record.projectId)
    const copy = await readCopy(record.folder)
    // The folder of a session may come from the state file. Access is only granted to a copy
    // that Endurance has made from this very project.
    if (copy?.repository !== root) {
      return {
        status: 'failed',
        message: message('claude.main.openCopy.gone', { folder: record.folder }),
      }
    }
    // Not with `open`, which would follow a link that has just taken the folder's place.
    projects.allow(copy.folder)
    // A copy that Endurance made from a trusted project is trusted too (IDE-130).
    return { status: 'opened', project: await projects.openAllowed(copy.folder, record.projectId) }
  })

  ipc.handle(claudeChannels.removeCopy, [isString, isTitle], (projectId, name) =>
    copyRemoval.removeOnRequest(projectId, name),
  )

  projects.onDidClose(({ id }) => {
    for (const { id: sessionId } of records.list(id)) tracking.forget(sessionId)
    records.removeProject(id)
    status.store.removeProject(id)
  })

  return {
    status: status.store,
    titleOf: (sessionId) => records.get(sessionId)?.title,
    pageGone() {
      page++
      for (const record of records.list()) {
        record.terminalId = null
        record.problem = null
        status.reset(record.id, record.projectId)
      }
    },
  }
}
