import { defineStore } from 'pinia'
import { onScopeDispose, reactive, watch } from 'vue'
import type {
  ClaudeSessionInfo,
  CreatedClaudeSession,
  ProjectCopies,
  RestartMode,
  ResumeProblem,
} from '../../../shared/claude'
import { initialClaudeStatus, type ClaudeStatus } from '../../../shared/claude-status'
import { programStatusReporting } from '../claude/program-status'
import { claudeScrollbackLines } from '../terminal/display'
import { message, type LocalizedText } from '../../../shared/i18n'
import type { TerminalDisplay } from '../terminal/display'
import { newLineKey } from '../terminal/keys'
import { useLayoutStore } from './layout'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'
import { singleFlight } from './single-flight'
import { activateTab, removeTab } from './tab-set'
import { useTerminalStore, type TerminalConnection } from './terminal'

export type ClaudeSessionStatus = 'starting' | 'running' | 'exited' | 'failed'

/** Why a session does not run: from before, or because its claude has ended since (IDE-191). */
export type SessionProblem =
  // `unused` is never shown: such a session starts anew by itself.
  | Exclude<ResumeProblem, { kind: 'unused' }>
  /** claude could not be started at all. */
  | { kind: 'not-started' }
  /** claude has ended in this run (`/exit`, a crash); nothing is wrong with the session. */
  | { kind: 'ended' }

export interface ClaudeTab {
  /** The id of the session in the main process. */
  readonly id: string
  /** The id of the terminal it runs in; another one after each restart. */
  terminalId: string
  title: string
  /** How far the program has come: started, ended, or not started. */
  status: ClaudeSessionStatus
  /** What claude is doing, as the main process detects it. */
  activity: ClaudeStatus
  /** With the status `exited`. */
  exitCode: number | null
  /** With the status `exited`: the signal that ended claude, otherwise null. */
  signal: number | null
  /** Why the session does not run, once its claude has ended; null while there is no reason. */
  problem: SessionProblem | null
  /**
   * Whether claude finished or failed a turn (`done`, `error`) while another project was in
   * front, and the user has not come back to the project since (IDE-191).
   */
  unseen: boolean
}

export interface ClaudeTabs {
  tabs: ClaudeTab[]
  activeId: string | null
  /** Counts up whenever the cursor should go into the active session. */
  focusRequests: number
  /** A new session is being set up. */
  creating: boolean
  /** The last attempt found no claude. */
  notInstalled: boolean
  /** The last failure; written with `show` where it is displayed. */
  error: LocalizedText | null
  /** Which copies the project and its sessions are in, as last heard. */
  copies: ProjectCopies
  /** What the user has to know about the copy of a closed session. */
  copyNotice: LocalizedText | null
}

export const useClaudeStore = defineStore('claude', () => {
  // Also what asks before a project with running sessions closes: one question with its jobs.
  const terminals = useTerminalStore()
  const projects = useProjectsStore()
  // A session that is chosen or started is in the right column, which is unfolded for it (IDE-175).
  const layout = useLayoutStore()
  const bridge = window.endurance.claude

  /** The terminals of the sessions, by session id. */
  const connections = new Map<string, TerminalConnection>()
  /** A second ask while a session closes gets the answer of the first. */
  const closeOnce = singleFlight<string, boolean>()

  function drop(id: string): void {
    connections.get(id)?.dispose()
    connections.delete(id)
  }

  const states = createProjectStates(() => {
    const view = reactive<ClaudeTabs>({
      tabs: [],
      activeId: null,
      focusRequests: 0,
      creating: false,
      notInstalled: false,
      error: null,
      copies: { own: null, sessions: {} },
      copyNotice: null,
    })
    // The main process keeps it for the next start.
    watch(
      () => view.activeId,
      (id) => {
        if (id !== null) bridge.activate(id)
      },
    )
    onScopeDispose(() => {
      // The main process ends the programs when the project closes there.
      for (const { id } of view.tabs) drop(id)
    })
    // `copyRequests` counts them, so that only the latest answer is taken.
    return { view, restored: false, copyRequests: 0 }
  })

  const stateOf = (projectId: string): ClaudeTabs | undefined => states.of(projectId)?.view

  const tabOf = (projectId: string, id: string): ClaudeTab | undefined =>
    stateOf(projectId)?.tabs.find((tab) => tab.id === id)

  // Here and not in a view: the view of a project that has not been in front is not mounted.
  const stopStatus = bridge.onStatusChanged(({ sessionId, projectId, current }) => {
    const tab = tabOf(projectId, sessionId)
    if (!tab) return
    tab.activity = current
    // Finished or failed behind the project in front: it stays marked until the user comes to
    // the project, where the tabs of its sessions show how each one is (IDE-191).
    tab.unseen =
      (current.phase === 'done' || current.phase === 'error') && projects.activeId !== projectId
  })

  /** The user comes to a project: whatever its sessions did meanwhile is in view. */
  function markSeen(projectId: string): void {
    for (const tab of stateOf(projectId)?.tabs ?? []) tab.unseen = false
  }

  /** Asks why a session did not go on, so that the user gets to see it and can continue it. */
  async function explain(tab: ClaudeTab, otherwise: SessionProblem): Promise<void> {
    const { terminalId } = tab
    const problem = await bridge.problem(tab.id).catch((cause: unknown) => {
      console.error(cause)
      return null
    })
    // Not if it has been started again meanwhile.
    if (tab.terminalId !== terminalId) return
    if (problem?.kind === 'unused') await replaceUnused(tab)
    else tab.problem = problem ?? otherwise
  }

  /** Runs claude for the session of the tab, in a new terminal. */
  function run(tab: ClaudeTab): void {
    const connection = terminals.connect({
      start: (terminalId, size) => bridge.start(tab.id, terminalId, size),
      extend: programStatusReporting((data) => bridge.reportProgramStatus(tab.id, data)),
      keys: newLineKey,
      scrollback: claudeScrollbackLines,
      title: () => tab.title,
      onStarted() {
        if (tab.status === 'starting') tab.status = 'running'
      },
      onExit({ exitCode, signal }) {
        tab.status = 'exited'
        tab.exitCode = exitCode
        tab.signal = signal
        void explain(tab, { kind: 'ended' })
      },
      onFailed() {
        tab.status = 'failed'
        void explain(tab, { kind: 'not-started' })
      },
    })
    tab.terminalId = connection.id
    connections.set(tab.id, connection)
  }

  /** Gives a session its tab, at the end, and its terminal, and starts claude there. */
  function add(view: ClaudeTabs, { id, title }: ClaudeSessionInfo): void {
    // Reactive before the connection exists, whose callbacks change it.
    const tab = reactive<ClaudeTab>({
      id,
      terminalId: '',
      title,
      status: 'starting',
      activity: { ...initialClaudeStatus },
      exitCode: null,
      signal: null,
      problem: null,
      unseen: false,
    })
    run(tab)
    view.tabs.push(tab)
  }

  /** Asks where the project and its sessions work. Branches can change at any time. */
  async function refreshCopies(projectId: string): Promise<void> {
    const state = states.of(projectId)
    if (!state) return
    const request = ++state.copyRequests
    try {
      const copies = await bridge.copies(projectId)
      // Asked every few seconds: the same answer must not make every view of it draw again.
      if (
        states.of(projectId) === state &&
        state.copyRequests === request &&
        JSON.stringify(state.view.copies) !== JSON.stringify(copies)
      ) {
        state.view.copies = copies
      }
    } catch (cause) {
      // Not for a project that has closed meanwhile.
      if (states.of(projectId) === state) console.error(cause)
    }
  }

  /** Shows what the main process still has of a project's sessions, and continues it. */
  async function restore(projectId: string): Promise<void> {
    const state = states.of(projectId)
    if (!state || state.restored) return
    state.restored = true
    // Also without sessions: the project folder itself can be a copy.
    void refreshCopies(projectId)
    const { view } = state
    try {
      const { sessions, activeId } = await bridge.list(projectId)
      // The project may have closed meanwhile.
      if (states.of(projectId) !== state) return
      for (const session of sessions) {
        if (!tabOf(projectId, session.id)) add(view, session)
      }
      // Without the cursor: the user has not asked for anything.
      view.activeId ??= activeId
      if (sessions.length > 0) await refreshCopies(projectId)
    } catch (cause) {
      console.error(cause)
      view.error = message('claude.error.loadSessions')
    }
  }

  // For the notifications: the main process has to know which project the user sees.
  watch(() => projects.activeId, (id) => bridge.reportFrontProject(id), { immediate: true })
  watch(
    () => projects.activeId,
    (id) => {
      if (id === null) return
      void refreshCopies(id)
      markSeen(id)
    },
  )

  // About a session that is gone, so it is shown in the column of its project.
  const stopCopyNotice = bridge.onCopyNotice(({ projectId, message: notice }) => {
    const view = stateOf(projectId)
    if (view) view.copyNotice = notice
  })

  // The user has clicked a notification. A modal dialog over the workbench stays, with what it
  // asks or holds; the session is in front behind it.
  const stopReveal = bridge.onRevealRequested(({ projectId, sessionId }) => {
    // The tab or the project may have been closed meanwhile.
    if (!tabOf(projectId, sessionId)) return
    projects.activate(projectId)
    activate(projectId, sessionId)
  })

  onScopeDispose(() => {
    stopStatus()
    stopCopyNotice()
    stopReveal()
  })

  /** A session that the user has just asked for comes to the front, with the cursor. */
  function show(view: ClaudeTabs, projectId: string, result: CreatedClaudeSession): void {
    view.notInstalled = result.status === 'not-installed'
    if (result.status !== 'created') return
    add(view, result.session)
    view.activeId = result.session.id
    layout.reveal('right')
    view.focusRequests++
    void refreshCopies(projectId)
  }

  /** A new session of the project. Only ever on the user's request. */
  async function createSession(projectId: string): Promise<void> {
    const state = states.of(projectId)
    if (!state || state.view.creating) return
    const { view } = state
    view.creating = true
    view.error = null
    try {
      const result = await bridge.create(projectId)
      // The project may have closed meanwhile.
      if (states.of(projectId) !== state) return
      show(view, projectId, result)
    } catch (cause) {
      console.error(cause)
      view.error = message('claude.error.createSession')
    } finally {
      view.creating = false
    }
  }

  /**
   * A new session in a copy of its own, called `name`. Resolves to why there is none, or to
   * null.
   */
  async function createCopySession(projectId: string, name: string): Promise<LocalizedText | null> {
    const state = states.of(projectId)
    if (!state) return null
    const { view } = state
    if (view.creating) return message('claude.error.alreadyCreating')
    view.creating = true
    view.error = null
    try {
      const result = await bridge.createInCopy(projectId, name)
      if (states.of(projectId) !== state) return null
      if (result.status === 'failed') return result.message
      show(view, projectId, result)
      return null
    } catch (cause) {
      console.error(cause)
      return message('claude.error.createSession')
    } finally {
      view.creating = false
    }
  }

  /** Opens the copy that a session works in as a project tab of its own. */
  async function openCopy(projectId: string, id: string): Promise<void> {
    const view = stateOf(projectId)
    if (!view) return
    view.error = null
    try {
      const result = await bridge.openCopy(id)
      if (result.status === 'opened') projects.show([result.project])
      else view.error = result.message
    } catch (cause) {
      console.error(cause)
      view.error = message('claude.error.openCopy')
    }
  }

  /** The sessions whose copy is being merged, so that a second click does nothing. */
  const merging = new Set<string>()

  /**
   * "Zweig … mergen" (IDE-194): merges the branch of the session's copy into the branch it was
   * made from, in this project. Only while the copies say that it can be done now; the main
   * process checks all again. A conflict is not an error: it stands in the change list.
   */
  async function mergeCopy(projectId: string, id: string): Promise<void> {
    const view = stateOf(projectId)
    const copy = view?.copies.sessions[id]
    if (!view || copy?.merge.state !== 'ready' || merging.has(id)) return
    merging.add(id)
    view.error = null
    try {
      const result = await window.endurance.git.mergeCopy(projectId, copy.name)
      if (result.status === 'refused') view.error = result.message
      else {
        const { branch, target } = result
        view.copyNotice = message(
          result.status === 'merged' ? 'claude.pane.merged' : 'claude.pane.mergeConflict',
          { branch, target },
        )
      }
    } catch (cause) {
      console.error(cause)
      view.error = message('claude.error.mergeCopy')
    } finally {
      merging.delete(id)
      // The button goes once the branch is merged.
      await refreshCopies(projectId)
    }
  }

  function activate(projectId: string, id: string, { focus } = { focus: true }): void {
    const view = stateOf(projectId)
    if (!view || !activateTab(view, id, focus)) return
    layout.reveal('right')
  }

  async function rename(projectId: string, id: string, title: string): Promise<void> {
    try {
      const kept = await bridge.rename(id, title)
      const tab = tabOf(projectId, id)
      if (tab) tab.title = kept
    } catch (cause) {
      console.error(cause)
    }
  }

  async function closeNow(projectId: string, id: string): Promise<boolean> {
    const view = stateOf(projectId)
    if (view) view.error = null
    try {
      // The main process asks if claude still runs.
      if (!(await bridge.close(id))) return false
    } catch (cause) {
      // The session stays; the pane says why nothing happened.
      console.error(cause)
      if (view) view.error = message('claude.error.close')
      return false
    }
    drop(id)
    if (view) removeTab(view, id)
    return true
  }

  /** Closes a session. Resolves to false if the user keeps it. */
  const close = (projectId: string, id: string): Promise<boolean> =>
    closeOnce(id, () => closeNow(projectId, id))

  /** Starts a session again that could not be continued, in the way the user chose. */
  async function restart(projectId: string, id: string, mode: RestartMode): Promise<void> {
    const view = stateOf(projectId)
    const tab = tabOf(projectId, id)
    const problem = tab?.problem
    if (!view || !tab || !problem) return
    // At once, so that asking again finds nothing to do.
    tab.problem = null
    view.error = null
    if (!(await startAgain(projectId, tab, mode, problem))) return
    if (view.activeId === id) view.focusRequests++
  }

  /** Begins anew, without a word, where claude has refused a conversation with nothing in it. */
  async function replaceUnused(tab: ClaudeTab): Promise<void> {
    const project = projects.projects.find(({ id }) => tabOf(id, tab.id) === tab)
    const view = project && stateOf(project.id)
    // The tab may have been closed meanwhile.
    if (!view) return
    // Nobody has asked for anything: the cursor only follows if it was in the old terminal.
    const hadCursor = connections.get(tab.id)?.display.focused
    if (!(await startAgain(project.id, tab, 'fresh', { kind: 'not-resumed' }))) return
    if (hadCursor && view.activeId === tab.id) view.focusRequests++
  }

  /**
   * Starts the session of a tab again, in a new terminal. False if that does not happen; the
   * tab then shows `otherwise`, unless it is gone.
   */
  async function startAgain(
    projectId: string,
    tab: ClaudeTab,
    mode: RestartMode,
    otherwise: SessionProblem,
  ): Promise<boolean> {
    try {
      await bridge.restart(tab.id, mode)
    } catch (cause) {
      console.error(cause)
      tab.problem = otherwise
      const view = stateOf(projectId)
      if (view) view.error = message('claude.error.restart')
      return false
    }
    // It may have been closed meanwhile.
    if (tabOf(projectId, tab.id) !== tab) return false
    drop(tab.id)
    Object.assign(tab, {
      status: 'starting',
      activity: { ...initialClaudeStatus },
      exitCode: null,
      signal: null,
    } satisfies Partial<ClaudeTab>)
    run(tab)
    // `fresh-in-project` takes the session out of its copy.
    void refreshCopies(projectId)
    return true
  }

  // Here and not in a view: also the sessions of projects that have not been in front go on.
  watch(
    () => projects.projects,
    (open) => {
      for (const { id } of open) void restore(id)
    },
    { immediate: true },
  )

  /** To read from outside the store; changes go through the actions below. */
  const viewOf: (projectId: string) => Readonly<ClaudeTabs> | undefined = stateOf

  return {
    stateOf: viewOf,
    /** Takes the note about a session that is gone away from the column of the project. */
    dismissCopyNotice(projectId: string): void {
      const view = stateOf(projectId)
      if (view) view.copyNotice = null
    },
    /** The × of the error above the sessions of a project. */
    dismissError(projectId: string): void {
      const view = stateOf(projectId)
      if (view) view.error = null
    },
    displayOf: (id: string): TerminalDisplay | undefined => connections.get(id)?.display,
    createSession,
    createCopySession,
    openCopy,
    mergeCopy,
    refreshCopies,
    activate,
    rename,
    close,
    restart,
  }
})
