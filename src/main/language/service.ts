import { isLanguageServerId, languageChannels, type LanguageServerId } from '../../shared/language'
import type { MainContext } from '../domain'
import { createLanguageManager, type LanguageManager, type ServerLauncher } from './manager'
import { pythonWatchOptions } from './python'
import { screenUiMessage } from './guard'
import { createWatchedFilesForwarder } from './scss'
import { launchSpec, type ServerPaths } from './servers'
import { currentPlatform } from '../platform'
import { createSwiftFilesForwarder, findSourcekitLsp, prepareSwift, refuseSwiftDocument } from './swift'

export interface LanguageDeps {
  /** Looked up when a server starts, so that a missing package fails that start, not the app. */
  paths(): ServerPaths
  environment(): Promise<Readonly<Record<string, string | undefined>>>
  launch: ServerLauncher
  /** Where the changes on disk come from (`files/path-events.ts`); returns how to stop listening. */
  fileEvents?(listener: (projectId: string, relative: string | null) => void): () => void
}

const isString = (value: unknown): value is string => typeof value === 'string'

/** The longest log line: a server's error output can quote the text of a file. */
export const maxLogChars = 300

/** One line for the console, cut off where it is long. */
function log(line: string): void {
  const text = line.length > maxLogChars ? `${line.slice(0, maxLogChars)}… (${line.length} characters)` : line
  console.error(`[language] ${text}`)
}

/** Connects the servers to the UI, and ends them with their project. Returns the manager. */
export function registerLanguageHandlers(
  { ipc, send, projects }: MainContext,
  { paths, environment, launch, fileEvents }: LanguageDeps,
): LanguageManager {
  const projectRoot = (projectId: string): string | undefined =>
    projects.list().find(({ id }) => id === projectId)?.root
  const manager = createLanguageManager({
    projectRoot,
    isTrusted: (projectId) => projects.isTrusted(projectId),
    specFor: (server: LanguageServerId, root, program) => launchSpec(server, paths(), root, program),
    locate: (server, env) =>
      server === 'swift' ? findSourcekitLsp(env, undefined, currentPlatform()) : Promise.resolve(undefined),
    prepare: (server, root, env) =>
      server === 'swift' ? prepareSwift(root, env, undefined, currentPlatform()) : Promise.resolve(undefined),
    admitOpen: { swift: refuseSwiftDocument },
    environment,
    launch,
    sendMessage: (message) => send(languageChannels.message, message),
    sendStatus: (status) => send(languageChannels.status, status),
    log,
  })

  ipc.handle(languageChannels.start, [isString, isLanguageServerId], (projectId, server) =>
    manager.start(projectId, server),
  )
  ipc.handle(languageChannels.stop, [isString], (projectId) => manager.stopProject(projectId))
  ipc.on(languageChannels.send, [isString, isLanguageServerId, isString], (projectId, server, message) => {
    const root = projectRoot(projectId)
    if (root === undefined) return
    // The page is the less trusted side: only what the editor's client sends goes on (IDE-142).
    const screened = screenUiMessage(message, root)
    if (!screened.ok) {
      log(`[${server} ${projectId}] dropped a message of the page: ${screened.reason}`)
      return
    }
    manager.send(projectId, server, screened.raw)
  })
  projects.onDidClose(({ id }) => {
    void manager.stopProject(id)
  })
  // The SCSS server does not watch files; what the file tree's watcher sees goes to it.
  const forwarder = createWatchedFilesForwarder({
    isActive: (projectId) => manager.isRunning(projectId, 'scss'),
    projectRoot,
    isOpen: (projectId, uri) => manager.isOpen(projectId, 'scss', uri),
    send: (projectId, changes) =>
      manager.notify(projectId, 'scss', 'workspace/didChangeWatchedFiles', { changes }),
  })
  // Neither does pyright.
  const pythonForwarder = createWatchedFilesForwarder({
    ...pythonWatchOptions,
    isActive: (projectId) => manager.isRunning(projectId, 'python'),
    projectRoot,
    isOpen: (projectId, uri) => manager.isOpen(projectId, 'python', uri),
    send: (projectId, changes) =>
      manager.notify(projectId, 'python', 'workspace/didChangeWatchedFiles', { changes }),
  })
  // Nor does sourcekit-lsp; it asks the client to tell it (`swift.ts`).
  const swiftForwarder = createSwiftFilesForwarder({
    isActive: (projectId) => manager.isRunning(projectId, 'swift'),
    projectRoot,
    send: (projectId, changes) =>
      manager.notify(projectId, 'swift', 'workspace/didChangeWatchedFiles', { changes }),
  })
  fileEvents?.((projectId, relative) => {
    forwarder.onPath(projectId, relative)
    pythonForwarder.onPath(projectId, relative)
    swiftForwarder.onPath(projectId, relative)
  })
  return manager
}
