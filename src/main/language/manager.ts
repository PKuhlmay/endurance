import type {
  LanguageMessage,
  LanguageServerId,
  LanguageServerStatus,
} from '../../shared/language'
import { message, type LocalizedText } from '../../shared/i18n'
import { ServerConnection, type ConnectionHandlers } from './connection'
import { LanguageHub, type Endpoint, type HubOptions } from './hub'
import { LanguageSetupError, watchState, type Prepared, type StateWatch } from './prepare'
import type { ServerProcess } from './server-process'
import type { LaunchSpec } from './servers'

/** Starts the process of a server. The real one is `spawnServer`; tests bring their own. */
export type ServerLauncher = (
  spec: LaunchSpec,
  env: Readonly<Record<string, string | undefined>>,
) => ServerProcess

export interface RestartPolicy {
  /** A server that ends more often than this within `windowMs` is not started again. */
  maxCrashes: number
  windowMs: number
  /** The pause before the process is started again. */
  delayMs: number
}

export const defaultRestartPolicy: RestartPolicy = { maxCrashes: 3, windowMs: 60_000, delayMs: 500 }

/** How often the state on disk of a server that watches one is looked at. */
const defaultPollMs = 1500

/** Why a document may not be opened, and what the UI says about it. */
export interface Refusal {
  reason: string
  notice: LocalizedText | null
}

/** Looks at a document before the server is told it is open; null lets it pass. */
export type OpenCheck = (
  projectRoot: string,
  env: Readonly<Record<string, string | undefined>>,
  uri: string,
) => Promise<Refusal | null>

export interface ManagerOptions {
  /** The folder of an open project; undefined for one that is not open. */
  projectRoot(projectId: string): string | undefined
  /**
   * Whether the user trusts the project's folder (IDE-130). A server runs what the folder
   * names (an interpreter, a build server, a plugin), so none starts for a folder that is not
   * trusted. This is the gate; the UI only spares itself the call.
   */
  isTrusted(projectId: string): boolean
  /**
   * What it takes to start the server of a project, asked for at every process, so also for a
   * restart. Throws or rejects if it cannot be started (a project without a Swift package):
   * `start` then answers `failed`. It may look at the project's files, which is why it can
   * take a while (IDE-131): a process that was dropped meanwhile is not started.
   */
  specFor(
    server: LanguageServerId,
    projectRoot: string,
    program: string | undefined,
  ): LaunchSpec | Promise<LaunchSpec>
  /**
   * The program of a native server (sourcekit-lsp), looked up at every `start`; undefined for a
   * server that runs on Node. A rejection fails that start (it answers `failed`), nothing else.
   */
  locate?(
    server: LanguageServerId,
    env: Readonly<Record<string, string | undefined>>,
  ): Promise<string | undefined>
  /**
   * What a server needs done before its process starts (the Swift server for an Xcode project),
   * after `locate` and at every `start`. A rejection fails that start; a `LanguageSetupError`
   * brings the sentence for the user with it. What it returns can say that the server has to
   * start again when something on disk changes.
   */
  prepare?(
    server: LanguageServerId,
    projectRoot: string,
    env: Readonly<Record<string, string | undefined>>,
  ): Promise<Prepared | undefined>
  /**
   * A check that a document must pass before the server is told it is open, per server (the
   * Swift server opens a workspace for the folder of a file that has a build server file,
   * IDE-132). Resolves to null if the file may be opened; otherwise the server is ended and
   * answers `failed`. Messages of such a server are handed over in order, one after the other,
   * so that none passes a file that is still being checked. A check that throws refuses.
   */
  admitOpen?: Partial<Record<LanguageServerId, OpenCheck>>
  /** How often the state of `Prepared.watch` is looked at, in ms. */
  pollMs?: number
  /** What the processes get as their environment: the user's, never `process.env`. */
  environment(): Promise<Readonly<Record<string, string | undefined>>>
  launch: ServerLauncher
  sendMessage(message: LanguageMessage): void
  sendStatus(status: LanguageServerStatus): void
  log?(line: string): void
  policy?: RestartPolicy
  /** How long the hub of a server pair waits for the servers; the defaults are 30 s. */
  hub?: HubOptions
}

/** A server of a project, from the first `start` until the project closes. */
interface Entry {
  projectId: string
  server: LanguageServerId
  root: string
  env: Readonly<Record<string, string | undefined>>
  /** Where the program of a native server is; a restart uses it again. */
  program: string | undefined
  generation: number
  state: LanguageServerStatus['state']
  /** What the UI says while the server runs but cannot do everything (see `Prepared`). */
  notice: LocalizedText | null
  /** Looks for what makes the process start again (a finished build); ends with the entry. */
  watch: StateWatch | null
  /** The process that runs now; null while it waits to be started again, or after a failure. */
  connection: Endpoint | null
  /** When the process ended on its own, newest last. */
  crashes: number[]
  restart: ReturnType<typeof setTimeout> | null
  /** Set when the entry is dropped: what ends then is not a crash. */
  dropped: boolean
  /** The messages of the UI that wait for a check (`ManagerOptions.admitOpen`), in order. */
  inbox: Promise<void>
}

export interface LanguageManager {
  /** Starts a fresh process, after ending the one that ran for this project and server. */
  start(projectId: string, server: LanguageServerId): Promise<LanguageServerStatus>
  send(projectId: string, server: LanguageServerId, message: string): void
  /** Whether a process of this server runs for the project. */
  isRunning(projectId: string, server: LanguageServerId): boolean
  /** Whether the UI has the file open in the server. */
  isOpen(projectId: string, server: LanguageServerId, uri: string): boolean
  /** A notification of the app itself to the server. Dropped if no process runs. */
  notify(projectId: string, server: LanguageServerId, method: string, params: object): void
  /** Ends every server of the project. Resolves when the processes are gone. */
  stopProject(projectId: string): Promise<void>
  stopAll(): Promise<void>
  /** Ends every process at once, without a goodbye. For the moment the app quits. */
  killAll(): void
}

const restrictedNotice = message('language.restricted')

const keyOf = (projectId: string, server: LanguageServerId): string => `${projectId}\n${server}`

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The URI of a `textDocument/didOpen` message of the UI; null for any other message. */
function openedUri(raw: string): string | null {
  if (!raw.includes('textDocument/didOpen')) return null
  try {
    const { method, params } = JSON.parse(raw) as {
      method?: unknown
      params?: { textDocument?: { uri?: unknown } }
    }
    const uri = params?.textDocument?.uri
    return method === 'textDocument/didOpen' && typeof uri === 'string' ? uri : null
  } catch {
    return null
  }
}

export function createLanguageManager(options: ManagerOptions): LanguageManager {
  const { launch, specFor, sendMessage, sendStatus } = options
  const policy = options.policy ?? defaultRestartPolicy
  const log = options.log ?? (() => undefined)
  const entries = new Map<string, Entry>()
  /**
   * The generation each server of each project has reached. It outlives the entry: a process
   * that was dropped, and one that starts for the same key later, must not share a number, or
   * the UI takes a late message of the old one for the new one (IDE-145).
   */
  const generations = new Map<string, number>()
  /** The start of each key that is on its way, so that two starts never overlap. */
  const starts = new Map<string, Promise<unknown>>()
  /** Counted up when servers are ended on request: a start that began earlier gives up. */
  const projectStops = new Map<string, number>()
  let allStops = 0
  const stopsOf = (projectId: string): number => allStops + (projectStops.get(projectId) ?? 0)

  const statusOf = (entry: Entry, reason: string | null = null): LanguageServerStatus => ({
    projectId: entry.projectId,
    server: entry.server,
    state: entry.state,
    generation: entry.generation,
    reason,
    notice: entry.notice,
  })

  /**
   * Starts a process for the entry, which gets the next generation. The entry may be dropped
   * while the spec is looked up: then no process starts.
   */
  async function run(entry: Entry): Promise<void> {
    entry.generation += 1
    generations.set(keyOf(entry.projectId, entry.server), entry.generation)
    entry.state = 'running'
    const { generation } = entry
    const spec = await specFor(entry.server, entry.root, entry.program)
    if (entry.dropped) return
    const label = `${spec.label} ${entry.projectId}`
    const handlers: ConnectionHandlers = {
      // What a process says after it was dropped or replaced is not for the UI any more.
      toUi: (message) => {
        if (entry.dropped || entry.connection !== connection) return
        sendMessage({ projectId: entry.projectId, server: entry.server, generation, message })
      },
      log: (line) => log(`[${label}] ${line}`),
      onEnd: (reason) => {
        if (entry.dropped || entry.connection !== connection) return
        entry.connection = null
        crashed(entry, reason)
      },
    }
    // A server with a companion (vtsls and the Vue server) is one process pair for the UI.
    const connection: Endpoint = spec.companion
      ? new LanguageHub(spec, (each) => launch(each, entry.env), handlers, options.hub)
      : new ServerConnection(launch(spec, entry.env), spec, handlers)
    entry.connection = connection
  }

  /** The process ended on its own: start it again, unless that keeps happening. */
  function crashed(entry: Entry, reason: string): void {
    const now = Date.now()
    entry.crashes = [...entry.crashes.filter((at) => now - at < policy.windowMs), now]
    log(`[${entry.server} ${entry.projectId}] ${reason}`)
    if (entry.crashes.length > policy.maxCrashes) {
      entry.state = 'failed'
      sendStatus(
        statusOf(entry, `${reason} (${entry.crashes.length} times within ${policy.windowMs / 1000} s)`),
      )
      return
    }
    entry.state = 'restarting'
    sendStatus(statusOf(entry, reason))
    entry.restart = setTimeout(() => {
      entry.restart = null
      if (entry.dropped) return
      run(entry).then(
        () => {
          if (!entry.dropped) sendStatus(statusOf(entry))
        },
        // Nothing to wait for: the process never existed, so no exit will report it.
        (error: unknown) => {
          if (!entry.dropped) crashed(entry, `could not start: ${messageOf(error)}`)
        },
      )
    }, policy.delayMs)
  }

  /**
   * What the process was started on has changed on disk (a build is done): ends it and starts a
   * new one, which reads the new state. Not a crash, so it is not counted as one.
   */
  async function startAgain(entry: Entry, notice: LocalizedText | null): Promise<void> {
    if (entry.dropped) return
    entry.notice = notice
    const old = entry.connection
    // Waiting to be started after a crash, or failed: the next process reads the new state anyway.
    if (old === null || entry.state !== 'running') return
    entry.connection = null
    entry.state = 'restarting'
    sendStatus(statusOf(entry, 'the state on disk changed'))
    await old.shutdown()
    if (entry.dropped) return
    try {
      await run(entry)
    } catch (error) {
      if (!entry.dropped) crashed(entry, `could not start: ${messageOf(error)}`)
      return
    }
    if (!entry.dropped) sendStatus(statusOf(entry))
  }

  /**
   * Hands a message of the UI to `target`, the process it was sent for, after the check that a
   * `didOpen` has to pass. A message that waited while its process was replaced is dropped: the
   * new process has not been initialized by the UI yet, and the file was opened for the old one.
   */
  async function deliver(entry: Entry, target: Endpoint, admit: OpenCheck, raw: string): Promise<void> {
    if (entry.dropped || entry.connection !== target) return
    const uri = openedUri(raw)
    if (uri !== null) {
      let refusal: Refusal | null
      try {
        refusal = await admit(entry.root, entry.env, uri)
      } catch (error) {
        refusal = { reason: `could not check ${uri}: ${messageOf(error)}`, notice: null }
      }
      if (refusal !== null) {
        await refuse(entry, target, refusal)
        return
      }
    }
    // The entry may have been dropped or its process replaced while the check ran.
    if (!entry.dropped && entry.connection === target) target.fromUi(raw)
  }

  /** Ends the process `target` of an entry for good reason: it answers `failed`, with the notice. */
  async function refuse(entry: Entry, target: Endpoint, refusal: Refusal): Promise<void> {
    if (entry.dropped || entry.connection !== target) return
    log(`[${entry.server} ${entry.projectId}] ${refusal.reason}`)
    const old = target
    entry.connection = null
    entry.state = 'failed'
    entry.notice = refusal.notice
    sendStatus(statusOf(entry, refusal.reason))
    await old.shutdown()
  }

  /** Drops the entry and ends its process. */
  async function drop(entry: Entry): Promise<void> {
    entry.dropped = true
    entry.watch?.stop()
    if (entry.restart) clearTimeout(entry.restart)
    entry.restart = null
    const { connection } = entry
    entry.connection = null
    const key = keyOf(entry.projectId, entry.server)
    if (entries.get(key) === entry) entries.delete(key)
    await connection?.shutdown()
  }

  /**
   * One start. It has several awaits before the process exists, and the project may be closed,
   * the servers stopped or the folder distrusted in each of them: the state is looked at again
   * after every one (IDE-145). Never runs beside another start of the same key (`start`).
   */
  async function startOnce(
    projectId: string,
    server: LanguageServerId,
    stops: number,
  ): Promise<LanguageServerStatus> {
    const root = options.projectRoot(projectId)
    if (root === undefined) throw new Error(`Project is not open: ${projectId}`)
    const key = keyOf(projectId, server)
    const generationNow = (): number => generations.get(key) ?? 0
    const notTrusted = (): LanguageServerStatus => {
      log(`[${server} ${projectId}] not started: the folder is not trusted`)
      return {
        projectId,
        server,
        state: 'failed',
        generation: generationNow(),
        reason: 'the folder is not trusted',
        notice: restrictedNotice,
      }
    }
    if (!options.isTrusted(projectId)) return notTrusted()
    // A server that cannot be started here (no Xcode, no Swift package) is not an error of the
    // app: the answer says `failed` and why, nothing is registered, and the next start tries again.
    const failed = (reason: string, notice: LocalizedText | null = null): LanguageServerStatus => {
      log(`[${server} ${projectId}] could not start: ${reason}`)
      return { projectId, server, state: 'failed', generation: generationNow(), reason, notice }
    }
    /** Why this start must not go on, as the answer; null while it may. */
    const halted = (): LanguageServerStatus | null => {
      if (options.projectRoot(projectId) === undefined || stopsOf(projectId) !== stops) {
        return failed('the project was closed or the server stopped while it started')
      }
      return options.isTrusted(projectId) ? null : notTrusted()
    }
    const env = await options.environment()
    let stopped = halted()
    if (stopped) return stopped
    const before = entries.get(key)
    if (before) await drop(before)
    stopped = halted()
    if (stopped) return stopped
    let program: string | undefined
    let prepared: Prepared | undefined
    try {
      program = await options.locate?.(server, env)
      stopped = halted()
      if (stopped) return stopped
      prepared = await options.prepare?.(server, root, env)
    } catch (error) {
      return failed(messageOf(error), error instanceof LanguageSetupError ? error.notice : null)
    }
    stopped = halted()
    if (stopped) return stopped
    const entry: Entry = {
      projectId,
      server,
      root,
      env,
      program,
      // Continues where the last process of this server stopped, so that a late message of it
      // cannot be taken for one of the new process.
      generation: generationNow(),
      state: 'running',
      notice: prepared?.notice ?? null,
      watch: null,
      connection: null,
      crashes: [],
      restart: null,
      dropped: false,
      inbox: Promise.resolve(),
    }
    entries.set(key, entry)
    try {
      await run(entry)
    } catch (error) {
      // No process, so nothing will report an end: this start has failed.
      entry.dropped = true
      if (entries.get(key) === entry) entries.delete(key)
      return failed(messageOf(error))
    }
    // The servers were ended while the spec was looked up: no process was started.
    if (entry.dropped) return failed('the project was closed or the server stopped while it started')
    const watch = prepared?.watch
    if (watch) {
      entry.watch = watchState({
        initial: watch.initial,
        read: watch.read,
        intervalMs: options.pollMs ?? defaultPollMs,
        onChange: (state) => void startAgain(entry, watch.noticeFor(state)),
      })
    }
    return statusOf(entry)
  }

  return {
    start(projectId, server) {
      // One start at a time per key: the next begins when the one before it is done, and then
      // sees the entry it left (and ends its process).
      const key = keyOf(projectId, server)
      // Counted when the start is asked for: ending the servers after that cancels it.
      const stops = stopsOf(projectId)
      const next = (starts.get(key) ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => startOnce(projectId, server, stops))
      starts.set(key, next)
      const clear = (): void => {
        if (starts.get(key) === next) starts.delete(key)
      }
      next.then(clear, clear)
      return next
    },

    send(projectId, server, message) {
      const entry = entries.get(keyOf(projectId, server))
      const target = entry?.connection
      if (!entry || !target) return
      const admit = options.admitOpen?.[server]
      if (!admit) {
        target.fromUi(message)
        return
      }
      entry.inbox = entry.inbox.then(() => deliver(entry, target, admit, message))
    },

    isRunning: (projectId, server) => entries.get(keyOf(projectId, server))?.connection != null,

    isOpen: (projectId, server, uri) =>
      entries.get(keyOf(projectId, server))?.connection?.isOpen(uri) ?? false,

    notify(projectId, server, method, params) {
      entries.get(keyOf(projectId, server))?.connection?.notify(method, params)
    },

    stopProject(projectId) {
      // A start that is on its way gives up when it sees this.
      projectStops.set(projectId, (projectStops.get(projectId) ?? 0) + 1)
      return Promise.all(
        [...entries.values()].filter((entry) => entry.projectId === projectId).map(drop),
      ).then(() => undefined)
    },

    stopAll() {
      allStops += 1
      return Promise.all([...entries.values()].map(drop)).then(() => undefined)
    },

    killAll() {
      allStops += 1
      for (const entry of entries.values()) {
        entry.dropped = true
        entry.watch?.stop()
        entry.connection?.kill()
      }
      entries.clear()
    },
  }
}
