/** Interface of the "language" domain: language servers per project, reached through the bridge. */
import type { LocalizedText } from './i18n'
import { baseName } from './paths'

export const languageChannels = {
  /** Request: starts the server of a project with a fresh process. */
  start: 'language:start',
  /** Request: ends every server of a project that stays open (it went to the background). */
  stop: 'language:stop',
  /** One-way: one JSON-RPC message from the UI to the server. */
  send: 'language:send',
  /** Event: one JSON-RPC message from the server to the UI. */
  message: 'language:message',
  /** Event: the process of a server changed its state. */
  status: 'language:status',
} as const

/** The servers there are. More are added by the tickets of stage 4. */
export type LanguageServerId = 'typescript' | 'scss' | 'python' | 'swift'

export const languageServerIds: readonly LanguageServerId[] = [
  'typescript',
  'scss',
  'python',
  'swift',
]

/** What the status bar calls a server. */
export const languageServerNames: Record<LanguageServerId, string> = {
  typescript: 'TypeScript-Server',
  scss: 'SCSS-Server',
  python: 'Python-Server',
  swift: 'Swift-Server',
}

export const isLanguageServerId = (value: unknown): value is LanguageServerId =>
  languageServerIds.includes(value as LanguageServerId)

/**
 * - `running`: a process was started. The UI has to initialize it (LSP `initialize`).
 * - `restarting`: the process ended on its own; a new one is coming, with the next generation.
 * - `failed`: it ended too often in a short time. Nothing starts it again except `start`.
 */
export type LanguageServerState = 'running' | 'restarting' | 'failed'

export interface LanguageServerStatus {
  projectId: string
  server: LanguageServerId
  state: LanguageServerState
  /**
   * Counts the processes of this server in this project, from 1. A new process knows nothing
   * of what the UI told the one before, so the UI starts over with every new generation.
   */
  generation: number
  /** With `restarting` and `failed`: what happened, for the log. */
  reason: string | null
  /**
   * A sentence for the user that the status bar shows while the server runs but is limited
   * ("Kein Build gefunden …") or after it failed for a cause the user can fix
   * ("xcode-build-server fehlt …"). Null if there is nothing to say.
   */
  notice: LocalizedText | null
}

export interface LanguageMessage {
  projectId: string
  server: LanguageServerId
  /** The process the message comes from. */
  generation: number
  /** One JSON-RPC message, without the `Content-Length` header of the LSP. */
  message: string
}

export interface LanguageApi {
  /**
   * Starts the server for a project that is open, and stops the one that ran before for the
   * same project and server (a new page knows nothing of what the old one told it). Resolves
   * when the process is spawned. Whoever calls this is the only client of that server.
   */
  start(projectId: string, server: LanguageServerId): Promise<LanguageServerStatus>
  /**
   * Ends every server of a project and forgets them, so that the next `start` is a fresh one.
   * Resolves when the processes are gone. The project stays open.
   */
  stop(projectId: string): Promise<void>
  /** Sends one JSON-RPC message. It is dropped if no process of that server is running. */
  send(projectId: string, server: LanguageServerId, message: string): void
  onMessage(listener: (message: LanguageMessage) => void): () => void
  onStatus(listener: (status: LanguageServerStatus) => void): () => void
}

/** LSP language ids by file ending. */
const languageIds = new Map<string, string>([
  ['ts', 'typescript'],
  ['mts', 'typescript'],
  ['cts', 'typescript'],
  ['tsx', 'typescriptreact'],
  ['js', 'javascript'],
  ['mjs', 'javascript'],
  ['cjs', 'javascript'],
  ['jsx', 'javascriptreact'],
  ['vue', 'vue'],
  ['scss', 'scss'],
  ['sass', 'sass'],
  ['css', 'css'],
  ['py', 'python'],
  ['pyi', 'python'],
  ['swift', 'swift'],
])

/** The language ids that the SCSS server takes. */
const stylesheetLanguageIds: ReadonlySet<string> = new Set(['scss', 'sass', 'css'])

/** The LSP language id of a file, by its name; null if no server takes the file. */
export function languageIdOf(path: string): string | null {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot < 0 ? null : (languageIds.get(name.slice(dot + 1).toLowerCase()) ?? null)
}

/** The server that works on a file, by its name; null if none does. */
export function serverFor(path: string): LanguageServerId | null {
  const languageId = languageIdOf(path)
  if (languageId === null) return null
  if (languageId === 'python') return 'python'
  if (languageId === 'swift') return 'swift'
  return stylesheetLanguageIds.has(languageId) ? 'scss' : 'typescript'
}
