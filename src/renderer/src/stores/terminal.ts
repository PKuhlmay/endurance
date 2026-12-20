import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { baseName } from '../../../shared/paths'
import {
  cleanTerminalTitle,
  type StartedTerminal,
  type TerminalExit,
  type TerminalSize,
} from '../../../shared/terminal'
import { t } from '../i18n'
import type { TerminalDisplay, TerminalExtension } from '../terminal/display'
import type { TerminalKeys } from '../terminal/keys'
import { createTerminalDisplay } from '../terminal/xterm-display'
import { useLayoutStore } from './layout'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'

/** The pty is told a new size at most this often. */
const resizeGapMs = 100

export type TerminalStatus = 'starting' | 'running' | 'exited' | 'failed'

export interface TerminalTab {
  /** Also the id of the terminal in the main process; another one after each `restart`. */
  id: string
  /** What the tab runs: the user's shell, or a script of a package.json. */
  readonly kind: 'shell' | 'script'
  /** The number that tells terminals with the same program apart. */
  readonly number: number
  /** What the tab shows: the name the user gave, else `automatic`. */
  title: string
  /** The title from the program and the number, which the tab goes back to without a name. */
  automatic: string
  /** Whether the user has given the tab a name; the program's title does not replace it then. */
  named: boolean
  status: TerminalStatus
  /** With the status `exited`. */
  exitCode: number | null
}

export interface TerminalTabs {
  tabs: TerminalTab[]
  activeId: string | null
  /** Counts up whenever the cursor should go into the active terminal. */
  focusRequests: number
  /** Why the last attempt to close a terminal did not work, in the language of the UI. */
  error: string | null
}

export interface ConnectOptions {
  /** Starts the program under `id`, through the bridge of its domain. */
  start(id: string, size: TerminalSize): Promise<StartedTerminal>
  extend?: TerminalExtension
  keys?: TerminalKeys
  /** The title of the tab, which the input of the terminal carries in its name (IDE-166). */
  title?(): string
  onStarted?(started: StartedTerminal): void
  onExit?(exit: TerminalExit): void
  /** The program could not be started. */
  onFailed?(): void
}

/** A terminal that is connected to a program of the main process. */
export interface TerminalConnection {
  readonly id: string
  readonly display: TerminalDisplay
  /**
   * Ends the program, after the user's consent if a job is running, and drops the terminal.
   * Resolves to false if it stays.
   */
  close(): Promise<boolean>
  /** Drops the terminal without ending anything: for a project that closes. */
  dispose(): void
}

function exitNotice({ exitCode, signal }: TerminalExit): string {
  // The numbers go in as text: an exit code is not a quantity to group by thousands.
  return signal === null
    ? t('terminal.exit.code', { code: String(exitCode) })
    : t('terminal.exit.signal', { signal: String(signal) })
}

/** The lowest number from 1 that no tab has. */
function freeNumber(tabs: readonly TerminalTab[]): number {
  let number = 1
  while (tabs.some((tab) => tab.number === number)) number++
  return number
}

/** What the output of the main process goes to. */
interface Link {
  receive(data: string): void
  exit(event: TerminalExit): void
}

export const useTerminalStore = defineStore('terminal', () => {
  const projects = useProjectsStore()
  const layout = useLayoutStore()
  const bridge = window.endurance.terminal

  /** All terminals there are, by id. Their displays work whether or not a view shows them. */
  const links = new Map<string, Link>()
  const connections = new Map<string, TerminalConnection>()

  // Before any terminal exists, so that no output can be missed.
  const stopData = bridge.onData(({ id, data }) => links.get(id)?.receive(data))
  const stopExit = bridge.onExit((event) => links.get(event.id)?.exit(event))
  onScopeDispose(() => {
    stopData()
    stopExit()
  })

  /** What went wrong with the last click on a path to an HTML file, in German. */
  const linkNotice = ref<string | null>(null)

  /** Opens a page whose path was clicked in the output; the main process judges the path. */
  async function openHtmlFile(path: string): Promise<void> {
    const name = baseName(path)
    try {
      const result = await bridge.openHtml(path)
      if (result.ok || result.reason === 'cancelled') linkNotice.value = null
      else if (result.reason === 'missing') linkNotice.value = t('terminal.link.missing', { name })
      else if (result.reason === 'denied') linkNotice.value = t('terminal.link.denied', { name })
      else linkNotice.value = t('terminal.link.failed', { name })
    } catch (cause) {
      console.error(cause)
      linkNotice.value = t('terminal.link.failed', { name })
    }
  }

  function connect(options: ConnectOptions): TerminalConnection {
    const id = crypto.randomUUID()
    let state: 'starting' | 'running' | 'ended' = 'starting'
    /** Typed before the program ran. */
    const waiting: string[] = []
    let closing: Promise<boolean> | null = null

    // Dragging a separator changes the size every frame, and the program redraws its screen for
    // each one (Claude does, on every SIGWINCH). A new size goes out at once if the last one is
    // older than `resizeGapMs`, else the latest goes out when the gap is over (IDE-183).
    let resizeSentAt = Number.NEGATIVE_INFINITY
    let resizeLater: ReturnType<typeof setTimeout> | undefined
    let latestSize: TerminalSize | null = null
    function sendSize(): void {
      clearTimeout(resizeLater)
      resizeLater = undefined
      if (latestSize === null || state !== 'running') return
      bridge.resize(id, latestSize)
      latestSize = null
      resizeSentAt = Date.now()
    }

    const display = createTerminalDisplay({
      send(data) {
        if (state === 'running') bridge.write(id, data)
        else if (state === 'starting') waiting.push(data)
      },
      resize(size) {
        if (state !== 'running') return
        latestSize = size
        const wait = resizeSentAt + resizeGapMs - Date.now()
        if (wait <= 0) sendSize()
        else resizeLater ??= setTimeout(sendSize, wait)
      },
      openHtml: (path) => void openHtmlFile(path),
      extend: options.extend,
      keys: options.keys,
    })

    const stopTitle = options.title
      ? watch(options.title, (title) => display.setTitle(title), { immediate: true })
      : undefined

    /** Output shows that the program runs, which may be before the start is confirmed. */
    function started(): void {
      if (state !== 'starting') return
      state = 'running'
      for (const data of waiting.splice(0)) bridge.write(id, data)
      // The terminal may have been fitted since the program was asked for.
      bridge.resize(id, display.size)
    }

    function dispose(): void {
      clearTimeout(resizeLater)
      if (!links.delete(id)) return
      connections.delete(id)
      stopTitle?.()
      display.dispose()
    }

    const connection: TerminalConnection = {
      id,
      display,
      close() {
        closing ??= bridge
          .close(id)
          .then((closed) => {
            if (closed) dispose()
            return closed
          })
          .finally(() => (closing = null))
        return closing
      },
      dispose,
    }
    links.set(id, {
      receive(data) {
        started()
        display.receive(data, () => bridge.acknowledge(id, data.length))
      },
      exit(event) {
        state = 'ended'
        waiting.length = 0
        display.notice(exitNotice(event))
        options.onExit?.(event)
      },
    })
    connections.set(id, connection)

    options.start(id, display.size).then(
      (program) => {
        if (!links.has(id)) return
        started()
        options.onStarted?.(program)
      },
      (cause: unknown) => {
        // Closing a terminal that is still starting makes the start fail.
        if (!links.has(id)) return
        console.error(cause)
        state = 'ended'
        waiting.length = 0
        display.notice(t('terminal.error.notStarted'))
        options.onFailed?.()
      },
    )
    return connection
  }

  // --- The shell tabs of each project ---------------------------------------------------

  const states = createProjectStates(() => {
    const state = {
      view: reactive<TerminalTabs>({ tabs: [], activeId: null, focusRequests: 0, error: null }),
      /** Whether a shell has been opened in this project. */
      used: false,
    }
    onScopeDispose(() => {
      // The main process ends the programs when the project closes there.
      for (const { id } of state.view.tabs) connections.get(id)?.dispose()
    })
    return state
  })

  const stateOf = (projectId: string): TerminalTabs | undefined => states.of(projectId)?.view

  /**
   * Opens a program of the main process in a new tab. `titled` makes the tab's title from the
   * name of the program (`first` until it runs) and the tab's number.
   */
  function openTab(
    projectId: string,
    focus: boolean,
    kind: TerminalTab['kind'],
    first: string,
    titled: (name: string, number: number) => string,
    start: ConnectOptions['start'],
  ): void {
    const state = states.of(projectId)
    if (!state) return
    state.used = true
    const { view } = state
    const number = freeNumber(view.tabs)
    // Reactive before the connection exists, whose callbacks change it.
    const automatic = titled(first, number)
    const tab = reactive<TerminalTab>({
      id: '',
      kind,
      number,
      title: automatic,
      automatic,
      named: false,
      status: 'starting',
      exitCode: null,
    })
    /** Runs the program in a new terminal, also for a start again (`restart`). */
    const launch = (): void => {
      const connection = connect({
        start,
        title: () => tab.title,
        onStarted({ title }) {
          tab.automatic = titled(title, number)
          if (!tab.named) tab.title = tab.automatic
          if (tab.status === 'starting') tab.status = 'running'
        },
        onExit({ exitCode }) {
          tab.status = 'exited'
          tab.exitCode = exitCode
        },
        onFailed() {
          tab.status = 'failed'
        },
      })
      tab.id = connection.id
    }
    launch()
    relaunches.set(tab, launch)
    view.tabs.push(tab)
    view.activeId = tab.id
    if (focus) view.focusRequests++
  }

  /** How to run the program of each tab again, in a terminal of its own. */
  const relaunches = new WeakMap<TerminalTab, () => void>()

  /**
   * Runs the program of an ended tab (the shell, or the script) again, in the same tab and in a
   * new terminal (IDE-194). Only on the user's request, never by itself. The cursor follows if
   * the tab is in front.
   */
  function restart(projectId: string, id: string): void {
    const view = stateOf(projectId)
    const tab = view?.tabs.find((each) => each.id === id)
    const relaunch = tab && relaunches.get(tab)
    if (!view || !tab || !relaunch) return
    if (tab.status !== 'exited' && tab.status !== 'failed') return
    const inFront = view.activeId === id
    // The old terminal has nothing left to say; its late word must not reach the tab.
    connections.get(id)?.dispose()
    tab.status = 'starting'
    tab.exitCode = null
    relaunch()
    if (inFront) {
      view.activeId = tab.id
      view.focusRequests++
    }
  }

  /** Opens the user's shell in the project, in a new tab. With `focus`, the cursor goes there. */
  function openShell(projectId: string, { focus } = { focus: true }): void {
    openTab(
      projectId,
      focus,
      'shell',
      t('terminal.shell'),
      (name, number) => (number === 1 ? name : `${name} ${number}`),
      (id, size) => bridge.openShell(projectId, id, size),
    )
  }

  /**
   * Runs a script of a package.json of the project in a new tab named like the script, and
   * shows the terminal pane. The main process reads the file and decides what runs.
   */
  function runScript(projectId: string, packageJson: string, script: string): void {
    if (!states.of(projectId)) return
    layout.showBottom('terminal')
    openTab(
      projectId,
      true,
      'script',
      script,
      (name) => name,
      (id, size) => bridge.runScript(projectId, id, size, packageJson, script),
    )
  }

  /** The shell that a project gets when its terminals are first shown. */
  function openFirstShell(projectId: string): void {
    // A shell runs the profile hooks of the folder (direnv, nvm): not unasked in a folder that the
    // user does not trust (IDE-130). A shell the user asks for with a click is another matter.
    if (projects.isRestricted(projectId)) return
    if (states.of(projectId)?.used === false) openShell(projectId, { focus: false })
  }

  function activate(projectId: string, id: string, { focus } = { focus: true }): void {
    const view = stateOf(projectId)
    if (!view?.tabs.some((tab) => tab.id === id)) return
    view.activeId = id
    if (focus) view.focusRequests++
  }

  /**
   * Gives a tab the name the user chose, which stays whatever the program reports later. An
   * empty name goes back to the automatic title. Only lives as long as the tab.
   */
  function rename(projectId: string, id: string, title: string): void {
    const tab = stateOf(projectId)?.tabs.find((each) => each.id === id)
    if (!tab) return
    const chosen = cleanTerminalTitle(title)
    tab.named = chosen !== ''
    tab.title = tab.named ? chosen : tab.automatic
  }

  /** Closes a shell tab. Resolves to false if the user keeps it. */
  async function close(projectId: string, id: string): Promise<boolean> {
    const connection = connections.get(id)
    if (!connection) return false
    const shown = stateOf(projectId)
    if (shown) shown.error = null
    try {
      if (!(await connection.close())) return false
    } catch (cause) {
      // The terminal stays; the pane says why nothing happened.
      console.error(cause)
      if (shown) shown.error = t('terminal.error.closeFailed')
      return false
    }
    const view = stateOf(projectId)
    const index = view?.tabs.findIndex((tab) => tab.id === id) ?? -1
    if (!view || index < 0) return true
    view.tabs.splice(index, 1)
    if (view.activeId === id) {
      // The right neighbour moves into its place; after the last tab it is the left one.
      view.activeId = (view.tabs[index] ?? view.tabs[index - 1])?.id ?? null
      view.focusRequests++
    }
    return true
  }

  // What runs in the project is asked when it closes, together with unsaved text (stores/closing.ts).

  /** To read from outside the store; changes go through the actions below. */
  const viewOf: (projectId: string) => Readonly<TerminalTabs> | undefined = stateOf

  return {
    connect,
    stateOf: viewOf,
    displayOf: (id: string): TerminalDisplay | undefined => connections.get(id)?.display,
    linkNotice: computed(() => linkNotice.value),
    dismissLinkNotice: (): void => {
      linkNotice.value = null
    },
    openShell,
    runScript,
    openFirstShell,
    activate,
    rename,
    close,
    restart,
  }
})
