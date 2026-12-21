/** The language servers as the UI uses them: one LSP client per project and server (IDE-38). */
import {
  LSPClient,
  serverDiagnostics,
  type LSPClientExtension,
  type Transport,
} from '@codemirror/lsp-client'
import type { Extension } from '@codemirror/state'
import { defineStore } from 'pinia'
import { onScopeDispose, reactive, watch } from 'vue'
import {
  languageIdOf,
  languageServerIds,
  serverFor,
  type LanguageServerId,
  type LanguageServerStatus,
} from '../../../shared/language'
import type { LocalizedText } from '../../../shared/i18n'
import { fileUri } from '../editor/language'
import { codeFeatures, highlightLanguage } from '../editor/lsp/features'
import { sanitizeServerHtml } from '../editor/lsp/sanitize'
import { useCodeStore } from './code'
import { createProjectStates } from './project-state'
import { useProblemsStore } from './problems'
import { useProjectsStore } from './projects'

/** What the UI knows about one server of a project. */
export interface ServerView {
  /** `idle` until the first file that the server takes is shown. */
  state: 'idle' | 'starting' | 'running' | 'restarting' | 'failed'
  /** Counts the clients that were connected; the editor connects its views again when it changes. */
  epoch: number
  /** What the main process says to the user about this server, or null. Written with `show` where it appears. */
  notice: LocalizedText | null
}

type ProjectServers = Record<LanguageServerId, ServerView>

/** Where the messages of the server go, and which process they must come from. */
interface Link {
  generation: number
  handler: ((message: string) => void) | null
}

interface Connection {
  client: LSPClient
  link: Link
}

/** A client lets the server ask for its settings; the main process answers (`workspace/configuration`). */
const settingsCapability: LSPClientExtension = {
  clientCapabilities: { workspace: { configuration: true } },
}

// A cold tsserver needs longer for its first answers than the 3 s that the client waits.
const requestTimeoutMs = 30_000

/**
 * How long a project stays in the background before its servers end (IDE-53): a TypeScript
 * server with the Vue server beside it holds 0.6 to 0.8 GB, and they are of no use to a project
 * nobody looks at. Coming back starts them again with the file that is shown.
 */
export const backgroundStopMs = 10 * 60_000

const keyOf = (projectId: string, server: LanguageServerId): string => `${projectId}\n${server}`

export const useLanguageStore = defineStore('language', () => {
  const projects = useProjectsStore()
  const problems = useProblemsStore()
  const code = useCodeStore()
  const connections = new Map<string, Connection>()
  const starting = new Map<string, Promise<Connection | null>>()
  /** The timers of projects in the background, until their servers end. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Projects whose servers ended in the background: a file shown there starts nothing. */
  const suspended = new Map<string, LanguageServerId[]>()
  /** The `stop` that is under way for a project; a new start waits for it. */
  const stopping = new Map<string, Promise<void>>()

  function disconnect(key: string): void {
    connections.get(key)?.client.disconnect()
    connections.delete(key)
  }

  const states = createProjectStates((project): ProjectServers => {
    onScopeDispose(() => {
      for (const server of languageServerIds) disconnect(keyOf(project.id, server))
    })
    return reactive(
      Object.fromEntries(
        languageServerIds.map((server) => [server, { state: 'idle', epoch: 0, notice: null }]),
      ) as ProjectServers,
    )
  })

  const viewOf = (projectId: string, server: LanguageServerId): ServerView | undefined =>
    states.of(projectId)?.[server]

  /**
   * Hands every `publishDiagnostics` to the problem list, for files that are not shown too.
   * It does not take the message: `serverDiagnostics()` still draws it in the shown file.
   */
  const collectProblems = (projectId: string, server: LanguageServerId): LSPClientExtension => ({
    notificationHandlers: {
      'textDocument/publishDiagnostics': (client, params: { uri?: unknown; diagnostics?: unknown }) => {
        if (typeof params.uri === 'string') {
          const isOpen = client.workspace.getFile(params.uri) !== null
          problems.report(projectId, server, params.uri, params.diagnostics, isOpen)
        }
        return false
      },
    },
  })

  /** A client for the process of this generation, connected to it through the bridge. */
  function connect(projectId: string, server: LanguageServerId, generation: number): Connection | null {
    const project = projects.find(projectId)
    const view = viewOf(projectId, server)
    if (!project || !view) return null
    const key = keyOf(projectId, server)
    disconnect(key)
    // A new process knows nothing of what the one before reported.
    problems.clearServer(projectId, server)
    const link: Link = { generation, handler: null }
    const transport: Transport = {
      send: (message) => {
        // A client that was replaced must not talk to the process that took its place.
        if (connections.get(key)?.link === link) window.endurance.language.send(projectId, server, message)
      },
      subscribe: (handler) => {
        link.handler = handler
      },
      unsubscribe: (handler) => {
        if (link.handler === handler) link.handler = null
      },
    }
    const client = new LSPClient({
      rootUri: fileUri(project.root),
      timeout: requestTimeoutMs,
      // What a server writes in its docs may contain HTML: only what is known to be harmless stays.
      sanitizeHTML: sanitizeServerHtml,
      highlightLanguage,
      extensions: [
        settingsCapability,
        collectProblems(projectId, server),
        serverDiagnostics(),
        ...codeFeatures(code.actionsFor(projectId)),
      ],
    })
    const connection = { client, link }
    connections.set(key, connection)
    client.connect(transport)
    view.state = 'running'
    view.epoch += 1
    // A server that starts for a project that is not shown (a file of it was restored).
    if (projects.activeId !== projectId) scheduleSuspend(projectId)
    return connection
  }

  function onMessage(projectId: string, server: LanguageServerId, generation: number, message: string): void {
    const link = connections.get(keyOf(projectId, server))?.link
    if (link?.generation === generation) link.handler?.(message)
  }

  function onStatus(status: LanguageServerStatus): void {
    const { projectId, server, state, generation } = status
    const view = viewOf(projectId, server)
    if (!view) return
    view.notice = status.notice
    if (state === 'running') {
      // A new process knows nothing of the old client: a new client starts over with it.
      if (connections.get(keyOf(projectId, server))?.link.generation !== generation) {
        connect(projectId, server, generation)
      }
    } else if (state === 'restarting') {
      view.state = 'restarting'
      problems.clearServer(projectId, server)
    } else {
      disconnect(keyOf(projectId, server))
      problems.clearServer(projectId, server)
      view.state = 'failed'
      view.epoch += 1
      console.error(`[language] ${server} of ${projectId} failed: ${status.reason ?? ''}`)
    }
  }

  // Once for the whole app; the bridge hands events of every project to every listener.
  const stopMessages = window.endurance.language.onMessage(
    ({ projectId, server, generation, message }) =>
      onMessage(projectId, server, generation, message),
  )
  const stopStatus = window.endurance.language.onStatus(onStatus)
  onScopeDispose(() => {
    stopMessages()
    stopStatus()
  })

  /** Ends the servers of a project that has been in the background for the whole delay. */
  async function suspend(projectId: string): Promise<void> {
    timers.delete(projectId)
    if (projects.activeId === projectId) return
    // A start that is under way would bring a process back after the stop.
    await Promise.all(
      languageServerIds.map((server) => starting.get(keyOf(projectId, server))),
    )
    if (projects.activeId === projectId || suspended.has(projectId)) return
    const running = languageServerIds.filter((server) => connections.has(keyOf(projectId, server)))
    if (running.length === 0) return
    for (const server of running) {
      disconnect(keyOf(projectId, server))
      problems.clearServer(projectId, server)
      const view = viewOf(projectId, server)
      if (view) {
        view.state = 'idle'
        view.notice = null
        // The editor of a file there lets go of the client that is gone.
        view.epoch += 1
      }
    }
    suspended.set(projectId, running)
    const done = window.endurance.language
      .stop(projectId)
      .catch((cause: unknown) => console.error(cause))
      .finally(() => stopping.delete(projectId))
    stopping.set(projectId, done)
  }

  /** Counts the delay for a project that is not shown. */
  function scheduleSuspend(projectId: string): void {
    if (timers.has(projectId)) return
    timers.set(projectId, setTimeout(() => void suspend(projectId), backgroundStopMs))
  }

  function cancelSuspend(projectId: string): void {
    clearTimeout(timers.get(projectId))
    timers.delete(projectId)
  }

  watch(
    () => projects.activeId,
    (now, before) => {
      if (before !== null && before !== undefined) scheduleSuspend(before)
      if (now === null) return
      cancelSuspend(now)
      const ended = suspended.get(now)
      if (!ended) return
      suspended.delete(now)
      // The editor that shows a file of the project connects again by the new epoch.
      for (const server of ended) {
        const view = viewOf(now, server)
        if (view) view.epoch += 1
      }
    },
    { flush: 'sync' },
  )

  projects.onDidClose(({ id }) => {
    cancelSuspend(id)
    suspended.delete(id)
  })

  // The user trusted the folder: the editors that showed a file without a server connect again,
  // and the first server starts, without a reload (IDE-130).
  projects.onDidTrust(({ id }) => {
    for (const server of languageServerIds) {
      const view = viewOf(id, server)
      if (view) view.epoch += 1
    }
  })

  /** Starts the server of a project and connects a client to it, once. */
  function ensureConnection(projectId: string, server: LanguageServerId): Promise<Connection | null> {
    const key = keyOf(projectId, server)
    const known = connections.get(key)
    if (known) return Promise.resolve(known)
    const pending = starting.get(key)
    if (pending) return pending
    const view = viewOf(projectId, server)
    if (!view) return Promise.resolve(null)
    view.state = 'starting'
    const started = window.endurance.language
      .start(projectId, server)
      .then((status): Connection | null => {
        // The project may have been closed while the process started.
        const current = viewOf(projectId, server)
        if (!current) return null
        current.notice = status.notice
        // The server cannot be started here (no Swift package, no Xcode): the main process
        // says so, and why, in its log. The status bar shows it; it is not an error of the app.
        if (status.state === 'failed') {
          current.state = 'failed'
          return null
        }
        return connections.get(key) ?? connect(projectId, server, status.generation)
      })
      .catch((cause: unknown): null => {
        console.error(cause)
        const failed = viewOf(projectId, server)
        if (failed) failed.state = 'failed'
        return null
      })
      .finally(() => starting.delete(key))
    starting.set(key, started)
    return started
  }

  /**
   * What an editor view of this file needs to show what the server says, or null if no server
   * takes the file, or the server failed. The first call for a project starts its server.
   * `retry`: for a file that the user has just brought to the front, so that a failed server
   * gets another chance.
   */
  async function supportFor(
    projectId: string,
    path: string,
    retry = false,
  ): Promise<Extension | null> {
    const server = serverFor(path)
    const languageId = languageIdOf(path)
    if (server === null || languageId === null) return null
    // A folder that is not trusted starts no server (IDE-130); the main process refuses too.
    if (projects.isRestricted(projectId)) return null
    if (viewOf(projectId, server)?.state === 'failed' && !retry) return null
    // Its servers ended in the background; the user coming back starts them.
    if (suspended.has(projectId)) return null
    await stopping.get(projectId)
    const connection = await ensureConnection(projectId, server)
    return connection ? connection.client.plugin(fileUri(path), languageId) : null
  }

  /** To read from outside the store: the store alone starts, stops and counts the servers. */
  const readView: (projectId: string, server: LanguageServerId) => Readonly<ServerView> | undefined =
    viewOf

  /**
   * Whether a language server runs for the project now. Without one, "no problems" says nothing:
   * nothing has looked (IDE-198).
   */
  function isRunning(projectId: string): boolean {
    return languageServerIds.some((server) => viewOf(projectId, server)?.state === 'running')
  }

  return {
    /** The state of a server in a project, reactive; undefined for a project that is not open. */
    viewOf: readView,
    isRunning,
    supportFor,
  }
})
