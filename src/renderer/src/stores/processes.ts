import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import type { RunningProcess } from '../../../shared/processes'
import type { Project } from '../../../shared/projects'
import { announce } from '../a11y/announcer'
import { t } from '../i18n'
import { useClaudeStore } from './claude'
import { useLayoutStore } from './layout'
import { useProjectsStore } from './projects'
import { useTerminalStore, type TerminalTab } from './terminal'

/** A script of a package.json that has ended with an error, and nobody has looked at it yet. */
export interface CrashedScript {
  projectId: string
  terminalId: string
  name: string
  exitCode: number | null
}

/** What runs in one project. */
export interface ProcessGroup {
  project: Project
  /** Whether the project is in front. */
  current: boolean
  running: RunningProcess[]
  crashed: CrashedScript[]
}

/**
 * What the title bar shows. `running` and `crashed` are always of the project in front, so that
 * the button beside the name never stops something that is out of sight; `others` is a number.
 */
export type FrontProcess =
  | { kind: 'none' }
  | { kind: 'running'; process: RunningProcess; more: number }
  | { kind: 'crashed'; script: CrashedScript; more: number }
  | { kind: 'others'; count: number }

/** What runs in the terminals and the Claude sessions of the open projects (IDE-206). */
export const useProcessesStore = defineStore('processes', () => {
  const projects = useProjectsStore()
  const terminals = useTerminalStore()
  const claude = useClaudeStore()
  const layout = useLayoutStore()
  const bridge = window.endurance.processes

  const processes = shallowRef<RunningProcess[]>([])
  /** Why the last attempt to stop something did not work. */
  const error = ref<string | null>(null)

  // By the id of the terminal, which a tab gets anew with every start.
  /** The scripts whose end somebody has seen, or has asked for. */
  const expected = reactive(new Set<string>())
  /** The scripts that start again as soon as they have ended. */
  const restarting = reactive(new Set<string>())
  /** What a script was called while it ran. */
  const names = new Map<string, string>()

  const scripts = computed(() =>
    projects.projects.flatMap(({ id: projectId }) =>
      (terminals.stateOf(projectId)?.tabs ?? [])
        .filter((tab) => tab.kind === 'script')
        .map((tab) => ({ projectId, tab })),
    ),
  )

  const crashed = computed<CrashedScript[]>(() =>
    scripts.value
      .filter(({ tab }) => tab.status === 'exited' && tab.exitCode !== 0 && !expected.has(tab.id))
      .map(({ projectId, tab }) => ({
        projectId,
        terminalId: tab.id,
        name: names.get(tab.id) ?? tab.title,
        exitCode: tab.exitCode,
      })),
  )

  /** Whether the terminal of a tab is what the user sees now. */
  const inView = (projectId: string, tab: TerminalTab): boolean =>
    projects.activeId === projectId &&
    layout.bottomShown.terminal &&
    terminals.stateOf(projectId)?.activeId === tab.id

  watch(
    () => scripts.value.filter(({ projectId, tab }) => tab.status === 'exited' && inView(projectId, tab)),
    (seen) => {
      for (const { tab } of seen) expected.add(tab.id)
    },
    { flush: 'sync' },
  )
  watch(
    () => scripts.value.filter(({ tab }) => tab.status === 'exited' && restarting.has(tab.id)),
    (ended) => {
      for (const { projectId, tab } of ended) {
        restarting.delete(tab.id)
        terminals.restart(projectId, tab.id)
      }
    },
  )
  watch(crashed, (now, before) => {
    for (const { terminalId, name } of now) {
      if (before.some((each) => each.terminalId === terminalId)) continue
      announce(t('processes.said.crashed', { name }))
    }
  })

  const groups = computed<ProcessGroup[]>(() =>
    projects.projects
      .map((project) => ({
        project,
        current: project.id === projects.activeId,
        running: processes.value.filter(({ projectId }) => projectId === project.id),
        crashed: crashed.value.filter(({ projectId }) => projectId === project.id),
      }))
      .filter(({ running, crashed: ended }) => running.length + ended.length > 0)
      .sort((a, b) => Number(b.current) - Number(a.current)),
  )

  const count = computed(() =>
    groups.value.reduce((sum, group) => sum + group.running.length + group.crashed.length, 0),
  )

  const front = computed<FrontProcess>(() => {
    if (count.value === 0) return { kind: 'none' }
    const here = groups.value.find((group) => group.current)
    const more = count.value - 1
    const script = here?.crashed.at(-1)
    if (script) return { kind: 'crashed', script, more }
    // The list comes in the order in which the processes have started.
    const process = here?.running.at(-1)
    if (process) return { kind: 'running', process, more }
    return { kind: 'others', count: count.value }
  })

  function take(now: RunningProcess[]): void {
    const before = processes.value
    processes.value = now
    for (const { source, terminalId, name } of now) if (source === 'script') names.set(terminalId, name)
    for (const old of before) {
      const current = now.find(({ id }) => id === old.id)
      if (!current && old.state !== 'running') announce(t('processes.said.ended', { name: old.name }))
      if (current?.state === 'stuck' && old.state !== 'stuck') {
        announce(t('processes.said.stuck', { name: old.name }))
      }
    }
  }

  // --- Watching, while the title bar is there --------------------------------------------

  let unsubscribe: (() => void) | null = null
  // A minimized or hidden window has nobody to look at the list.
  const follow = (): void => bridge.watch(!document.hidden)

  function start(): void {
    if (unsubscribe !== null) return
    unsubscribe = bridge.onChanged(take)
    document.addEventListener('visibilitychange', follow)
    follow()
  }

  function end(): void {
    if (unsubscribe === null) return
    unsubscribe()
    unsubscribe = null
    document.removeEventListener('visibilitychange', follow)
    bridge.detail(false)
    bridge.watch(false)
  }

  // --- What the user does ----------------------------------------------------------------

  async function stop(process: RunningProcess, force = false): Promise<boolean> {
    error.value = null
    expected.add(process.terminalId)
    try {
      // False: it has ended by itself meanwhile.
      return await bridge.stop(process.id, force)
    } catch (cause) {
      console.error(cause)
      error.value = t('processes.error.stop', { name: process.name })
      return false
    }
  }

  async function stopAll(): Promise<void> {
    const asked = processes.value
    if (!(await bridge.stopAll())) return
    for (const { terminalId } of asked) expected.add(terminalId)
  }

  /** Runs a script again: at once if it has ended, else as soon as it has. */
  async function restart(projectId: string, terminalId: string): Promise<void> {
    const running = processes.value.find((each) => each.terminalId === terminalId)
    if (!running) {
      terminals.restart(projectId, terminalId)
      return
    }
    restarting.add(terminalId)
    if (!(await stop(running)) && error.value !== null) restarting.delete(terminalId)
  }

  /** Brings the terminal or the Claude session to the front that something runs in. */
  function jump(projectId: string, terminalId: string): void {
    projects.activate(projectId)
    const session = claude.stateOf(projectId)?.tabs.find((tab) => tab.terminalId === terminalId)
    if (session) return claude.activate(projectId, session.id)
    if (!terminals.stateOf(projectId)?.tabs.some((tab) => tab.id === terminalId)) return
    layout.showBottom('terminal')
    terminals.activate(projectId, terminalId)
  }

  /** Where something was started: the tab of the terminal, or the Claude session. */
  function originOf(projectId: string, terminalId: string, session: string | null): string {
    if (session !== null) return t('processes.from.claude', { title: session })
    const tab = terminals.stateOf(projectId)?.tabs.find((each) => each.id === terminalId)
    return tab ? t('processes.from.terminal', { title: tab.title }) : ''
  }

  return {
    groups,
    count,
    front,
    error: computed(() => error.value),
    start,
    end,
    /** The list opens or closes: only open does it need to follow every second. */
    showDetail: (open: boolean): void => {
      if (open) error.value = null
      bridge.detail(open)
    },
    stop,
    stopAll,
    restart,
    jump,
    originOf,
    openPort: (id: string, port: number): void => bridge.openPort(id, port),
  }
})
