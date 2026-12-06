import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  StreamMessageReader,
  StreamMessageWriter,
  type Message,
  type ResponseMessage,
} from 'vscode-jsonrpc/node'
import { DocumentMirror, type ContentChange } from './documents'
import { settingFor, type LaunchSpec } from './servers'

export interface ConnectionHandlers {
  /** One JSON-RPC message that the UI is meant to get. */
  toUi(message: string): void
  /** A line the server wrote to its error output, or an error it logged. */
  log(line: string): void
  /** Once: the process ended, or could not start. `reason` says how. */
  onEnd(reason: string): void
}

/** What of a JSON-RPC message decides where it goes. */
interface Rpc {
  id?: number | string | null
  method?: string
  params?: unknown
}

interface DocumentParams {
  textDocument: { uri: string }
}

interface DidOpenParams {
  textDocument: { uri: string; text: string }
}

interface DidChangeParams extends DocumentParams {
  contentChanges: ContentChange[]
}

const shutdownId = 'endurance-shutdown'
const exitTimeoutMs = 2000

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * One language server process, as the UI's LSP client sees it. The messages go through as they
 * are, except for what the UI cannot do for the server:
 *
 * - Requests of the server (`workspace/configuration` and the like) are answered here. The
 *   client library of the UI answers every one with "not implemented", and vtsls needs its
 *   settings. Everything but the settings is answered with `null`, which is what a client that
 *   does not care for it says.
 * - Changes of a document always have a range (see `DocumentMirror`).
 * - The URIs of diagnostics are spelled as the UI spelled them.
 * - `window/logMessage` goes to the log instead of the console of the page.
 */
export class ServerConnection {
  private readonly writer: StreamMessageWriter
  private readonly documents = new DocumentMirror()
  private ended = false
  private answerShutdown: (() => void) | null = null

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly spec: LaunchSpec,
    private readonly handlers: ConnectionHandlers,
  ) {
    // A server that died closes its pipes; writing to them then is not an error to report.
    child.stdin.on('error', () => undefined)
    child.stderr.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) if (line.trim()) handlers.log(line)
    })
    this.writer = new StreamMessageWriter(child.stdin)
    const reader = new StreamMessageReader(child.stdout)
    reader.onError((error) => handlers.log(`cannot read the message: ${error.message}`))
    reader.listen((message) => this.fromServer(message))
    child.once('error', (error) => this.end(`could not start: ${error.message}`))
    child.once('exit', (code, signal) =>
      this.end(signal ? `ended by signal ${signal}` : `exited with code ${String(code)}`),
    )
  }

  /** Whether the process is gone. */
  get isEnded(): boolean {
    return this.ended
  }

  /** One message of the UI, as the client library wrote it. */
  fromUi(raw: string): void {
    if (this.ended) return
    let message: Rpc
    try {
      message = JSON.parse(raw) as Rpc
    } catch {
      this.handlers.log('dropped a message from the UI that is no JSON')
      return
    }
    if (!isObject(message)) return
    try {
      this.toServer(message)
    } catch (error) {
      this.handlers.log(`dropped a malformed message from the UI: ${String(error)}`)
    }
  }

  private toServer(message: Rpc): void {
    const { method, params } = message
    if (method === 'initialize' && this.spec.workspaceFolders) {
      this.write({ ...message, params: withWorkspaceFolder(params) })
      return
    }
    if (method === 'textDocument/didOpen') {
      const { textDocument } = params as DidOpenParams
      this.documents.didOpen(textDocument.uri, textDocument.text)
    } else if (method === 'textDocument/didClose') {
      this.documents.didClose((params as DocumentParams).textDocument.uri)
    } else if (method === 'textDocument/didChange') {
      const change = params as DidChangeParams
      const contentChanges = this.documents.didChange(change.textDocument.uri, change.contentChanges)
      if (contentChanges.length === 0) return
      this.write({ ...message, params: { ...change, contentChanges } })
      return
    }
    this.write(message)
  }

  /** Whether the UI has this file open, which the server then knows from the UI, not from disk. */
  isOpen(uri: string): boolean {
    return this.documents.isOpen(uri)
  }

  /** A notification of the app itself, such as `workspace/didChangeWatchedFiles`. */
  notify(method: string, params: object): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  /** Ends the process now, without a goodbye. */
  kill(): void {
    if (!this.ended) this.child.kill('SIGTERM')
  }

  /** Asks the server to end, and makes sure it does. Resolves when the process is gone. */
  async shutdown(): Promise<void> {
    if (this.ended) return
    const gone = new Promise<void>((resolve) => this.child.once('close', () => resolve()))
    const answered = new Promise<void>((resolve) => {
      this.answerShutdown = resolve
    })
    this.write({ jsonrpc: '2.0', id: shutdownId, method: 'shutdown' })
    await Promise.race([answered, delay(exitTimeoutMs)])
    this.write({ jsonrpc: '2.0', method: 'exit' })
    await Promise.race([gone, delay(exitTimeoutMs)])
    if (!this.ended) this.child.kill('SIGKILL')
    await Promise.race([gone, delay(exitTimeoutMs)])
  }

  private write(message: object): void {
    if (this.ended) return
    this.writer.write(message as Message).catch(() => undefined)
  }

  private fromServer(message: Message): void {
    const { id, method, params } = message as Rpc
    if (method !== undefined && id !== undefined && id !== null) {
      this.answerRequest(id, method, params)
    } else if (method === 'window/logMessage') {
      const { type, message: text } = params as { type: number; message: string }
      // vtsls logs this leftover of VS Code as an error after every start.
      if (type === 1 && text !== 'Command setContext not found') this.handlers.log(text)
    } else if (method === 'textDocument/publishDiagnostics') {
      const published = params as { uri: string }
      const uri = this.documents.uiUri(published.uri)
      this.handlers.toUi(JSON.stringify({ ...message, params: { ...published, uri } }))
    } else {
      if (id === shutdownId) this.answerShutdown?.()
      else this.handlers.toUi(JSON.stringify(message))
    }
  }

  private answerRequest(id: number | string, method: string, params: unknown): void {
    let result: object | null = null
    if (method === 'workspace/configuration') {
      const { items } = params as { items: { section?: string }[] }
      result = items.map((item) => settingFor(this.spec.settings, item.section))
    }
    const response: ResponseMessage = { jsonrpc: '2.0', id, result }
    this.write(response)
  }

  private end(reason: string): void {
    if (this.ended) return
    this.ended = true
    this.answerShutdown?.()
    this.handlers.onEnd(reason)
  }
}

/** The `initialize` params with the folder of `rootUri` as a workspace folder, if none is there. */
function withWorkspaceFolder(params: unknown): unknown {
  if (!isObject(params) || params['workspaceFolders'] != null) return params
  const { rootUri } = params
  if (typeof rootUri !== 'string') return params
  const name = decodeURIComponent(rootUri.slice(rootUri.lastIndexOf('/') + 1))
  return { ...params, workspaceFolders: [{ uri: rootUri, name }] }
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms).unref())
