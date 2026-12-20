import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { DocumentMirror, type ContentChange } from './documents'
import { settingFor, type LaunchSpec } from './servers'
import { frame, MessageFrames, peekMessage, type Rpc } from './wire'

export interface ConnectionHandlers {
  /** One JSON-RPC message that the UI is meant to get. */
  toUi(message: string): void
  /** A line the server wrote to its error output, or an error it logged. */
  log(line: string): void
  /** Once: the process ended, or could not start. `reason` says how. */
  onEnd(reason: string): void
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
const maxPartialLine = 64 * 1024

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
 *
 * Every other message is passed on as the text it came as, in both directions; the main process
 * looks at the start of a message from the server (`wire.ts`) and parses it only if it has to
 * change it (IDE-182).
 */
export class ServerConnection {
  private readonly documents = new DocumentMirror()
  private ended = false
  private answerShutdown: (() => void) | null = null
  private shutdownDone: Promise<void> | null = null
  /** The requests of the UI that the server has not answered yet. */
  private readonly openRequests = new Set<number | string>()

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly spec: LaunchSpec,
    private readonly handlers: ConnectionHandlers,
  ) {
    // A server that died closes its pipes; writing to them then is not an error to report.
    child.stdin.on('error', () => undefined)
    // A chunk ends anywhere: only a complete line is logged, and a character is not cut in two.
    const decoder = new StringDecoder('utf8')
    let partial = ''
    const logLines = (lines: string[]): void => {
      for (const line of lines) if (line.trim()) handlers.log(line)
    }
    child.stderr.on('data', (chunk: Buffer) => {
      partial += decoder.write(chunk)
      const lines = partial.split('\n')
      partial = lines.pop() ?? ''
      logLines(lines)
      // A server that never ends its line does not fill the memory.
      if (partial.length > maxPartialLine) {
        logLines([partial])
        partial = ''
      }
    })
    child.stderr.on('end', () => {
      logLines([partial + decoder.end()])
      partial = ''
    })
    const frames = new MessageFrames(
      (raw) => {
        try {
          this.fromServer(raw)
        } catch (error) {
          handlers.log(`cannot read the message: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
      (problem) => handlers.log(`cannot read the message: ${problem}`),
    )
    child.stdout.on('data', (chunk: Buffer) => frames.push(chunk))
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
      this.toServer(message, raw)
    } catch (error) {
      this.handlers.log(`dropped a malformed message from the UI: ${String(error)}`)
    }
  }

  private toServer(message: Rpc, raw: string): void {
    const { method, params } = message
    if (method !== undefined && message.id !== undefined && message.id !== null) {
      this.openRequests.add(message.id)
    }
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
    this.send(raw)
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
  shutdown(): Promise<void> {
    // Two callers share one goodbye: a second one would take over the answer of the first.
    this.shutdownDone ??= this.shutdownNow()
    return this.shutdownDone
  }

  private async shutdownNow(): Promise<void> {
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
    this.send(JSON.stringify(message))
  }

  /** Writes a message that is ready, as one piece, so that the messages stay in their order. */
  private send(body: string): void {
    if (this.ended) return
    try {
      this.child.stdin.write(frame(body))
    } catch {
      // The process is on its way out: its end is reported by its exit.
    }
  }

  private fromServer(raw: string): void {
    const head = peekMessage(raw)
    if (head === null) {
      this.handlers.log('dropped a message from the server that is no JSON object')
      return
    }
    const { id, method } = head
    const parsed = (): Rpc => head.parsed ?? (JSON.parse(raw) as Rpc)
    if (method !== undefined && id !== undefined) {
      this.answerRequest(id, method, raw, head.parsed)
    } else if (method === 'window/logMessage') {
      const { type, message: text } = parsed().params as { type: number; message: string }
      // vtsls logs this leftover of VS Code as an error after every start.
      if (type === 1 && text !== 'Command setContext not found') this.handlers.log(text)
    } else if (method === 'textDocument/publishDiagnostics') {
      const message = parsed()
      const published = message.params as { uri: string }
      const uri = this.documents.uiUri(published.uri)
      this.handlers.toUi(JSON.stringify({ ...message, params: { ...published, uri } }))
    } else {
      if (method === undefined && id !== undefined) this.openRequests.delete(id)
      if (id === shutdownId) this.answerShutdown?.()
      else this.handlers.toUi(raw)
    }
  }

  /** Answers a request of the server; only the two that carry something are read. */
  private answerRequest(id: number | string, method: string, raw: string, parsed: Rpc | null): void {
    let result: object | null = null
    if (method === 'workspace/configuration') {
      const { items } = (parsed ?? (JSON.parse(raw) as Rpc)).params as { items: { section?: string }[] }
      result = items.map((item) => settingFor(this.spec.settings, item.section))
    } else if (method === 'workspace/applyEdit') {
      const params = (parsed ?? (JSON.parse(raw) as Rpc)).params
      // LSP wants `{ applied }`, not null. The editor applies the edits of a code action itself
      // (completion, rename); an edit that a server pushes is not carried out, and the server is
      // told so, instead of being left to think it was.
      const { label } = isObject(params) ? params : {}
      this.handlers.log(`refused workspace/applyEdit${typeof label === 'string' ? ` (${label})` : ''}`)
      result = { applied: false, failureReason: 'The editor does not apply edits that a server asks for' }
    }
    this.write({ jsonrpc: '2.0', id, result })
  }

  private end(reason: string): void {
    if (this.ended) return
    this.ended = true
    this.answerShutdown?.()
    // What the UI still waits for will not come: it gets an error answer, not a request that hangs.
    for (const id of this.openRequests) {
      this.handlers.toUi(
        JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: `The language server ended (${reason})` } }),
      )
    }
    this.openRequests.clear()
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
