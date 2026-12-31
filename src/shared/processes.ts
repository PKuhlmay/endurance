/**
 * Interface of the "processes" domain (IDE-206): what runs in the terminals, the scripts and the
 * Claude sessions of the open projects, and stopping it. The UI names an entry by its id only;
 * which processes a signal reaches is decided in the main process.
 */
export const processesChannels = {
  /** UI to main: whether the window is in view and wants the list. */
  watch: 'processes:watch',
  /** UI to main: whether the list is open, which then changes faster. */
  detail: 'processes:detail',
  /** Main to UI: all entries, whenever something has changed. */
  changed: 'processes:changed',
  stop: 'processes:stop',
  stopAll: 'processes:stop-all',
  openPort: 'processes:open-port',
} as const

/**
 * `ending`: it has been asked to end. `stuck`: it still runs a while after that, and only the hard
 * way is left, which the user has to choose.
 */
export type ProcessState = 'running' | 'ending' | 'stuck'

export interface RunningProcess {
  /** Made by the main process; says nothing about the pid. */
  id: string
  projectId: string
  /** The terminal it was started in, which may be gone meanwhile. */
  terminalId: string
  /** A job in a shell, a script of a package.json, or a command that Claude has started. */
  source: 'shell' | 'script' | 'claude'
  /** With the source `claude`: the name of the session. */
  session: string | null
  /** The command, shortened: "pnpm dev". */
  name: string
  /** Milliseconds since 1970. */
  startedAt: number
  /** The TCP ports it listens on, lowest first. */
  ports: number[]
  state: ProcessState
}

export interface ProcessesApi {
  /** Tells the main process whether to read the processes. Nothing is read while it is `false`. */
  watch(active: boolean): void
  detail(open: boolean): void
  /**
   * Asks an entry to end, with everything it has started; `force` ends it at once. False if there
   * is no such entry any more.
   */
  stop(id: string, force: boolean): Promise<boolean>
  /** The same for all entries, after a question. False if the user keeps them. */
  stopAll(): Promise<boolean>
  /** Opens a port of an entry in the default browser. */
  openPort(id: string, port: number): void
  onChanged(listener: (processes: RunningProcess[]) => void): () => void
}
