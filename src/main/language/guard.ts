import { maxOpenBytes } from '../../shared/editor'
import { isAtOrBelowPath, pathOfFileUri, pathParts } from '../../shared/paths'

/**
 * What the page may say to a language server (IDE-142). The page is the less trusted side of the
 * bridge: a message that it sends reaches a program that loads code (`typescript.tsdk`,
 * `python.pythonPath`) and runs commands. So `language:send` lets through what the editor's
 * client really sends, and nothing else:
 *
 * - the methods of `allowedMethods` (the LSP client of the editor and `completionItem/resolve`),
 *   and answers to requests of the server;
 * - `workspace/executeCommand` only for `allowedCommands`;
 * - messages about a document only for a file of the project: the page never opens another one
 *   (a definition outside the project is announced, not opened). A file outside the project that
 *   the SERVER opens on its own (a package in a shared `node_modules`, an SDK) is not affected;
 * - `initialize` without `initializationOptions`, which the editor never sends and which can
 *   name a program, and with the project as its only root;
 * - no message larger than `maxMessageChars`.
 *
 * `workspace/didChangeConfiguration` is not on the list: the settings of a server are the ones the
 * main process answers `workspace/configuration` with (`servers.ts`).
 */
export type Screening = { ok: true; raw: string } | { ok: false; reason: string }

const allowedMethods: ReadonlySet<string> = new Set([
  'initialize',
  'initialized',
  '$/cancelRequest',
  'textDocument/didOpen',
  'textDocument/didChange',
  'textDocument/didClose',
  'textDocument/completion',
  'completionItem/resolve',
  'textDocument/hover',
  'textDocument/signatureHelp',
  'textDocument/definition',
  'textDocument/declaration',
  'textDocument/typeDefinition',
  'textDocument/implementation',
  'textDocument/references',
  'textDocument/rename',
  'textDocument/formatting',
  'workspace/executeCommand',
])

/** What the editor asks of `workspace/executeCommand` (`editor/lsp/definition.ts`), and no other. */
const allowedCommands: ReadonlySet<string> = new Set(['typescript.goToSourceDefinition'])

/** A file the editor opens is at most `maxOpenBytes`; its text in a JSON message is not longer than a few times that. */
export const maxMessageChars = 4 * maxOpenBytes

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null

const refuse = (reason: string): Screening => ({ ok: false, reason })

/** Whether a path names the project folder or something below it, without a `..` that leaves it. */
function isInProject(path: string, root: string): boolean {
  return !pathParts(path).some((part) => part === '..') && isAtOrBelowPath(path, root)
}

/** Whether a URI is a `file:` URI of the project. */
function isProjectUri(uri: unknown, root: string): boolean {
  if (typeof uri !== 'string') return false
  const path = pathOfFileUri(uri)
  return path !== null && isInProject(path, root)
}

/** Why `initialize` may not pass, or null; the project must be the only root. */
function initializeProblem(params: Json, root: string): string | null {
  const { rootUri, rootPath, workspaceFolders } = params
  if (typeof rootUri === 'string' && !isProjectUri(rootUri, root)) return `rootUri ${rootUri} is not in the project`
  if (typeof rootPath === 'string' && !isInProject(rootPath, root)) return `rootPath ${rootPath} is not in the project`
  if (Array.isArray(workspaceFolders)) {
    for (const folder of workspaceFolders) {
      if (!isRecord(folder) || !isProjectUri(folder['uri'], root)) return 'a workspace folder is not in the project'
    }
  }
  return null
}

/**
 * Looks at a message of the page for the server of the project in `root`. Returns the message to
 * pass on (the same text unless `initializationOptions` had to go), or why it is dropped.
 */
export function screenUiMessage(raw: string, root: string): Screening {
  if (raw.length > maxMessageChars) return refuse(`a message of ${raw.length} characters is too large`)
  let message: unknown
  try {
    message = JSON.parse(raw)
  } catch {
    return refuse('a message that is no JSON')
  }
  if (!isRecord(message)) return refuse('a message that is no object')
  const { method, params } = message
  // The answer to a request of the server.
  if (method === undefined) {
    return 'result' in message || 'error' in message ? { ok: true, raw } : refuse('a message without a method')
  }
  if (typeof method !== 'string' || !allowedMethods.has(method)) return refuse(`the method ${String(method)}`)
  if (method === 'initialize') {
    if (!isRecord(params)) return refuse('initialize without params')
    const problem = initializeProblem(params, root)
    if (problem !== null) return refuse(problem)
    if (!('initializationOptions' in params)) return { ok: true, raw }
    const rest = { ...params }
    delete rest['initializationOptions']
    return { ok: true, raw: JSON.stringify({ ...message, params: rest }) }
  }
  if (method === 'workspace/executeCommand') {
    const command = isRecord(params) ? params['command'] : undefined
    if (typeof command !== 'string' || !allowedCommands.has(command)) return refuse(`the command ${String(command)}`)
    const args = isRecord(params) ? params['arguments'] : undefined
    if (Array.isArray(args) && args[0] !== undefined && !isProjectUri(args[0], root)) {
      return refuse(`${command} for a file that is not in the project`)
    }
    return { ok: true, raw }
  }
  if (method.startsWith('textDocument/')) {
    const document = isRecord(params) ? params['textDocument'] : undefined
    const uri = isRecord(document) ? document['uri'] : undefined
    if (!isProjectUri(uri, root)) return refuse(`${method} for a file that is not in the project`)
  }
  return { ok: true, raw }
}
