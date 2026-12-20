import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { ServerConnection, type ConnectionHandlers } from './connection'
import {
  firstAnswer,
  isTaggedData,
  mergeCompletion,
  mergeDiagnostics,
  mergeHover,
  mergeLocations,
  mergeReferences,
  mergeRename,
} from './merge'
import type { LaunchSpec } from './servers'
import { peekMessage, type Rpc } from './wire'

/** What the manager needs of a running server, whether it is one process or the pair. */
export type Endpoint = Pick<
  ServerConnection,
  'fromUi' | 'kill' | 'shutdown' | 'isEnded' | 'isOpen' | 'notify'
>

type Json = Record<string, unknown>
type Side = 'typescript' | 'vue'

/** What stands for one request of the UI: the requests to the servers, and whether it was cancelled. */
interface Stand {
  calls: { side: Side; id: string }[]
  cancelled: boolean
}

interface Pending {
  resolve(result: unknown): void
  reject(error: Error): void
}

/**
 * The characters that open a completion in a `.vue` file and not in vtsls (`:` begins a prop,
 * `:headline`). The Vue server has many more (`=`, `>`, `(`, `-` ...), which would open the list
 * in every other keystroke; the words that follow open it anyway. The UI learns the characters
 * with the answer to `initialize`, when the Vue server does not run yet.
 */
export const vueTriggerCharacters: readonly string[] = [':']

/** Requests about a position in a file, which both servers answer for a `.vue` file. */
const mergers: Readonly<Record<string, (answers: readonly unknown[]) => unknown>> = {
  'textDocument/hover': mergeHover,
  'textDocument/definition': mergeLocations,
  'textDocument/references': mergeReferences,
  'textDocument/rename': mergeRename,
}

/** How long the hub waits for what it asks of a server, and for tsserver to start (IDE-147). */
export interface HubOptions {
  /** One request of the hub to a server; then it is given up, and the request that needed it fails. */
  requestTimeoutMs?: number
  /** Everything that `waitForTsserver` may take. */
  tsserverReadyTimeoutMs?: number
}

const defaultRequestTimeoutMs = 30_000
const defaultTsserverReadyTimeoutMs = 30_000
const tsserverPollMs = 100
const hubPrefix = 'hub:'

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null

const isVueFile = (uri: unknown): boolean => typeof uri === 'string' && uri.endsWith('.vue')

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The TypeScript server and the Vue server of a project, as ONE server for the UI. The UI's
 * client library holds one plugin per file, so for a `.vue` file the two have to be asked here
 * and their answers put together (`merge.ts`). What the hub does:
 *
 * - `.ts` files only ever go to vtsls, whose messages pass as they are. Without a `.vue` file
 *   the Vue server does not run at all.
 * - The Vue server starts with the first message about a `.vue` file, after vtsls has had it:
 *   it asks for its project right away, and caches an answer that came too early.
 * - The Vue server has no TypeScript of its own. It sends `tsserver/request` and waits for
 *   `tsserver/response`; the hub passes each to vtsls (`typescript.tsserverRequest`) and always
 *   answers, with `null` if that fails, or the Vue server waits forever.
 * - Both publish diagnostics for the same file, each list replacing its own earlier one. The UI
 *   gets the two together, or one would erase the other.
 * - If either process ends, so does the pair (the Vue server's state is tied to vtsls's
 *   tsserver), and the manager starts both again.
 */
export class LanguageHub implements Endpoint {
  private readonly typescript: ServerConnection
  private readonly vueSpec: LaunchSpec
  private vue: ServerConnection | null = null
  private vueStarted: Promise<ServerConnection> | null = null
  /** Messages to the Vue server, one after the other, behind its start. */
  private vueQueue: Promise<void> = Promise.resolve()
  private ended = false
  /** The manager is ending the pair: what ends then is no reason to end the other. */
  private shuttingDown = false
  private nextId = 1
  private readonly pending = new Map<string, Pending>()
  /** The hub's requests that stand for a request of the UI, so that its cancel can follow. */
  private readonly forUi = new Map<number | string, Stand>()
  private initializeId: number | string | null = null
  private initializeParams: Json = {}
  /** The characters that vtsls itself opens a completion with. */
  private typescriptTriggers = new Set<string>()
  private readonly diagnostics = new Map<string, Partial<Record<Side, unknown[]>>>()
  /** The requests of the UI that the hub itself answers, and has not yet. */
  private readonly answering = new Set<number | string>()
  private readonly requestTimeoutMs: number
  private readonly tsserverReadyTimeoutMs: number

  constructor(
    spec: LaunchSpec,
    private readonly launch: (spec: LaunchSpec) => ChildProcessWithoutNullStreams,
    private readonly handlers: ConnectionHandlers,
    options: HubOptions = {},
  ) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? defaultRequestTimeoutMs
    this.tsserverReadyTimeoutMs = options.tsserverReadyTimeoutMs ?? defaultTsserverReadyTimeoutMs
    if (!spec.companion) throw new Error('The hub needs a Vue server to run beside the server')
    this.vueSpec = spec.companion
    this.typescript = this.connect('typescript', spec)
  }

  get isEnded(): boolean {
    return this.ended
  }

  /** Whether the UI has this file open in vtsls, which then has its text from the UI. */
  isOpen(uri: string): boolean {
    return this.typescript.isOpen(uri)
  }

  /** A notification of the app itself; only vtsls takes it (the SCSS server has no hub). */
  notify(method: string, params: object): void {
    this.typescript.notify(method, params)
  }

  private connect(side: Side, spec: LaunchSpec): ServerConnection {
    const prefix = side === 'vue' ? '[vue] ' : ''
    return new ServerConnection(this.launch(spec), spec, {
      toUi: (message) => this.fromServer(side, message),
      log: (line) => this.handlers.log(`${prefix}${line}`),
      onEnd: (reason) => this.end(`${side} server ${reason}`),
    })
  }

  private connectionOf(side: Side): ServerConnection | null {
    return side === 'typescript' ? this.typescript : this.vue
  }

  /** One of the pair ended: the other goes with it, and the manager hears of it once. */
  private end(reason: string): void {
    if (this.ended) return
    this.ended = true
    for (const entry of this.pending.values()) entry.reject(new Error(reason))
    this.pending.clear()
    this.forUi.clear()
    // The requests that the hub would have answered itself: nothing will, so the page is told.
    for (const id of this.answering) {
      this.handlers.toUi(
        JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: `The language server ended (${reason})` } }),
      )
    }
    this.answering.clear()
    if (!this.shuttingDown) {
      for (const connection of [this.typescript, this.vue]) void connection?.shutdown()
    }
    this.handlers.onEnd(reason)
  }

  kill(): void {
    this.typescript.kill()
    this.vue?.kill()
  }

  async shutdown(): Promise<void> {
    // A Vue server that is not started yet will not be (see `startVue`).
    this.shuttingDown = true
    await Promise.all([this.typescript.shutdown(), this.vue?.shutdown()])
  }

  // ---- from the UI ----------------------------------------------------------------------

  fromUi(raw: string): void {
    if (this.ended) return
    let message: Rpc
    try {
      message = JSON.parse(raw) as Rpc
    } catch {
      this.handlers.log('dropped a message from the UI that is no JSON')
      return
    }
    if (typeof message !== 'object' || message === null) return
    const { id, method } = message
    if (method === undefined) {
      this.typescript.fromUi(raw)
    } else if (id === undefined || id === null) {
      this.notification(message, raw)
    } else {
      this.request(id, method, message.params, raw)
    }
  }

  private notification(message: Rpc, raw: string): void {
    const { method, params } = message
    if (method === '$/cancelRequest' && isRecord(params) && params['id'] !== undefined) {
      const stand = this.forUi.get(params['id'] as number | string)
      if (stand) {
        // A request that is not sent yet (the Vue server is on its way up) is cancelled when it is.
        stand.cancelled = true
        for (const { side, id } of stand.calls) this.sendTo(side, { method, params: { id } })
        return
      }
    }
    // vtsls first: it has to know a file before the Vue server asks about its project.
    this.typescript.fromUi(raw)
    if (method === 'textDocument/didClose' && isRecord(params) && isRecord(params['textDocument'])) {
      this.diagnostics.delete(String(params['textDocument']['uri'] ?? ''))
    }
    if (isRecord(params) && this.concernsVue(method, params)) {
      this.vueQueue = this.vueQueue.then(() => this.toVue(raw)).catch(() => undefined)
    }
  }

  /** Whether a notification is about a `.vue` file, which the Vue server has to know too. */
  private concernsVue(method: string | undefined, params: Json): boolean {
    if (!method?.startsWith('textDocument/')) return false
    const document = params['textDocument']
    return isRecord(document) && isVueFile(document['uri'])
  }

  private async toVue(raw: string): Promise<void> {
    const vue = await this.startVue()
    vue.fromUi(raw)
  }

  private request(id: number | string, method: string, params: unknown, raw: string): void {
    if (method === 'initialize') {
      this.initializeId = id
      if (isRecord(params)) this.initializeParams = params
      this.typescript.fromUi(raw)
    } else if (method === 'completionItem/resolve') {
      this.resolveItem(id, params, raw)
    } else if (this.isMerged(method, params)) {
      void this.merged(id, method, params)
    } else if (method === 'textDocument/completion' && this.addedTrigger(params)) {
      // Only `.vue` files have a reason for a character that vtsls did not announce.
      void this.answer(id, () => Promise.resolve(null))
    } else {
      this.typescript.fromUi(raw)
    }
  }

  /** Whether a completion was opened by a character that only the Vue server asked for. */
  private addedTrigger(params: unknown): boolean {
    const context = isRecord(params) ? params['context'] : undefined
    const character = isRecord(context) ? context['triggerCharacter'] : undefined
    return (
      typeof character === 'string' &&
      vueTriggerCharacters.includes(character) &&
      !this.typescriptTriggers.has(character)
    )
  }

  private isMerged(method: string, params: unknown): boolean {
    if (method !== 'textDocument/completion' && !(method in mergers)) return false
    if (!isRecord(params)) return false
    const document = params['textDocument']
    return isRecord(document) && isVueFile(document['uri'])
  }

  /** An item of the Vue server goes back to it, with the `data` it gave. Every other to vtsls. */
  private resolveItem(id: number | string, item: unknown, raw: string): void {
    if (!isRecord(item) || !isTaggedData(item['data'])) {
      this.typescript.fromUi(raw)
      return
    }
    const { data } = item['data']
    void this.answer(id, () => this.ask('vue', 'completionItem/resolve', { ...item, data }))
  }

  private async merged(id: number | string, method: string, params: unknown): Promise<void> {
    await this.answer(id, async () => {
      const stand: Stand = { calls: [], cancelled: false }
      this.forUi.set(id, stand)
      try {
        const asked = [
          this.ask('typescript', method, params, stand),
          this.ask('vue', method, params, stand),
        ]
        // A rename is all or nothing: half of it would break the code. For anything else the
        // server that has an answer is enough; only when both fail does the request.
        const [fromTypescript, fromVue] =
          method === 'textDocument/rename' ? await Promise.all(asked) : await this.eitherOrBoth(asked)
        if (method === 'textDocument/completion') {
          return mergeCompletion([
            { answer: fromTypescript, tag: false },
            { answer: fromVue, tag: true },
          ])
        }
        return (mergers[method] ?? firstAnswer)([fromTypescript, fromVue])
      } finally {
        this.forUi.delete(id)
      }
    })
  }

  /** The answers of both servers; one that failed counts as no answer if the other has one. */
  private async eitherOrBoth(asked: Promise<unknown>[]): Promise<unknown[]> {
    const settled = await Promise.allSettled(asked)
    const failure = settled.find((each) => each.status === 'rejected')
    if (failure && settled.every((each) => each.status === 'rejected')) throw failure.reason
    return settled.map((each) => {
      if (each.status === 'fulfilled') return each.value
      this.handlers.log(`a request failed, the other answer is used: ${messageOf(each.reason)}`)
      return null
    })
  }

  /** Sends what `compute` returns as the answer to a request of the UI, or its failure as an error. */
  private async answer(id: number | string, compute: () => Promise<unknown>): Promise<void> {
    this.answering.add(id)
    let response: Json
    try {
      response = { id, result: (await compute()) ?? null }
    } catch (error) {
      response = { id, error: { code: -32603, message: messageOf(error) } }
    }
    // Not there any more: the pair ended meanwhile and the page has its error (`end`).
    if (!this.answering.delete(id) || this.ended) return
    this.handlers.toUi(JSON.stringify({ jsonrpc: '2.0', ...response }))
  }

  // ---- requests of the hub --------------------------------------------------------------

  private sendTo(side: Side, message: Json): void {
    const connection = this.connectionOf(side)
    connection?.fromUi(JSON.stringify({ jsonrpc: '2.0', ...message }))
  }

  /**
   * A request of the hub to one server. The Vue server is started for it if need be, and has
   * the notifications that came before the request.
   */
  private async ask(
    side: Side,
    method: string,
    params: unknown,
    stand?: Stand,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<unknown> {
    if (side === 'typescript') return this.send(this.typescript, side, method, params, stand, timeoutMs)
    await this.vueQueue
    return this.send(await this.startVue(), side, method, params, stand, timeoutMs)
  }

  /**
   * One request to a server. It is given up after `timeoutMs`: the server is told to cancel it,
   * the entry is removed, and the one who waits gets an error (IDE-147).
   */
  private send(
    connection: ServerConnection,
    side: Side,
    method: string,
    params: unknown,
    stand?: Stand,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<unknown> {
    if (this.ended) return Promise.reject(new Error('The language server ended'))
    const id = `${hubPrefix}${this.nextId++}`
    stand?.calls.push({ side, id })
    const answered = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return
        this.sendTo(side, { method: '$/cancelRequest', params: { id } })
        reject(new Error(`${method} timed out after ${timeoutMs} ms`))
      }, timeoutMs)
      timer.unref()
      this.pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer)
          resolve(result)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
    })
    connection.fromUi(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    if (stand?.cancelled) this.sendTo(side, { method: '$/cancelRequest', params: { id } })
    return answered
  }

  /**
   * Starts the Vue server, once: vtsls must answer for TypeScript first (the Vue server asks it
   * for its project, and keeps even an empty first answer), then the Vue server is initialized
   * like the UI initialized vtsls.
   */
  private startVue(): Promise<ServerConnection> {
    this.vueStarted ??= (async () => {
      await this.waitForTsserver()
      // The pair may be on its way out: no new process then.
      if (this.ended || this.shuttingDown) throw new Error('The language server ended')
      const vue = this.connect('vue', this.vueSpec)
      this.vue = vue
      const root = this.rootUri()
      const capabilities = isRecord(this.initializeParams['capabilities'])
        ? this.initializeParams['capabilities']
        : {}
      const workspace = isRecord(capabilities['workspace']) ? capabilities['workspace'] : {}
      await this.send(vue, 'vue', 'initialize', {
        ...this.initializeParams,
        workspaceFolders: this.initializeParams['workspaceFolders'] ?? [{ uri: root, name: 'workspace' }],
        capabilities: {
          ...capabilities,
          workspace: { ...workspace, configuration: true, workspaceFolders: true },
        },
        initializationOptions: {},
      })
      this.sendTo('vue', { method: 'initialized', params: {} })
      return vue
    })().catch((error: unknown) => {
      this.end(`could not start the Vue server: ${messageOf(error)}`)
      throw error
    })
    return this.vueStarted
  }

  private rootUri(): string {
    const { rootUri } = this.initializeParams
    return typeof rootUri === 'string' ? rootUri : pathToFileURL(this.vueSpec.cwd).href
  }

  /** Polls until tsserver says its version: only then does it answer for a project. */
  private async waitForTsserver(): Promise<void> {
    const deadline = Date.now() + this.tsserverReadyTimeoutMs
    while (Date.now() < deadline) {
      if (this.ended) throw new Error('The language server ended')
      // A question that is not answered must not outlast the deadline.
      const remaining = Math.max(1, deadline - Date.now())
      const status = await this.tsserver('status', {}, Math.min(this.requestTimeoutMs, remaining)).catch(
        () => null,
      )
      if (isRecord(status) && typeof status['version'] === 'string') return
      await new Promise<void>((resolve) => setTimeout(resolve, tsserverPollMs))
    }
    throw new Error('tsserver did not become ready in time')
  }

  /** A command for tsserver, through vtsls. The `body` of the answer, or null. */
  private async tsserver(command: string, args: unknown, timeoutMs?: number): Promise<unknown> {
    const response = await this.ask(
      'typescript',
      'workspace/executeCommand',
      { command: 'typescript.tsserverRequest', arguments: [command, args] },
      undefined,
      timeoutMs,
    )
    return isRecord(response) ? (response['body'] ?? null) : null
  }

  // ---- from the servers -----------------------------------------------------------------

  /**
   * What a server says. Only what the hub itself reads is parsed: the answers to its own requests,
   * the answer to `initialize`, diagnostics (merged) and `tsserver/request`. Every other message
   * of vtsls, completion lists among them, goes on as the text it came as (IDE-182).
   */
  private fromServer(side: Side, raw: string): void {
    const head = peekMessage(raw)
    if (head === null) return
    const { id, method } = head
    const parsed = (): Rpc => head.parsed ?? (JSON.parse(raw) as Rpc)
    if (method === undefined && id !== undefined) {
      this.response(side, id, raw, parsed)
    } else if (method === 'textDocument/publishDiagnostics') {
      this.publish(side, parsed())
    } else if (side === 'vue') {
      if (method === 'tsserver/request') this.forwardToTsserver(parsed().params)
      // Everything else the Vue server says is about itself.
    } else {
      this.handlers.toUi(raw)
    }
  }

  private response(side: Side, answered: number | string, raw: string, parsed: () => Rpc): void {
    const id = String(answered)
    const waiting = this.pending.get(id)
    if (waiting) {
      const message = parsed()
      this.pending.delete(id)
      if (message.error) waiting.reject(new Error(message.error.message ?? 'The server failed'))
      else waiting.resolve(message.result ?? null)
    } else if (side === 'typescript' && !id.startsWith(hubPrefix)) {
      // (An answer to a request of the hub that nobody waits for any more is dropped.)
      this.handlers.toUi(answered === this.initializeId ? this.withVue(parsed()) : raw)
    }
  }

  /** The answer to `initialize` of vtsls, with what the Vue server adds to completion. */
  private withVue(message: Rpc): string {
    const result = message.result
    if (!isRecord(result) || !isRecord(result['capabilities'])) return JSON.stringify(message)
    const capabilities = result['capabilities']
    const completion = isRecord(capabilities['completionProvider']) ? capabilities['completionProvider'] : {}
    const triggers = Array.isArray(completion['triggerCharacters'])
      ? (completion['triggerCharacters'] as string[])
      : []
    this.typescriptTriggers = new Set(triggers)
    return JSON.stringify({
      ...message,
      result: {
        ...result,
        capabilities: {
          ...capabilities,
          completionProvider: {
            ...completion,
            resolveProvider: true,
            triggerCharacters: [...new Set([...triggers, ...vueTriggerCharacters])],
          },
        },
      },
    })
  }

  /** Both servers publish for a `.vue` file; each list replaces the one before it of its server. */
  private publish(side: Side, message: Rpc): void {
    const params = message.params
    if (!isRecord(params) || typeof params['uri'] !== 'string' || !Array.isArray(params['diagnostics'])) return
    const uri = params['uri']
    const perServer = this.diagnostics.get(uri) ?? {}
    perServer[side] = params['diagnostics']
    this.diagnostics.set(uri, perServer)
    // No `version`: the two servers number the file on their own.
    this.handlers.toUi(
      JSON.stringify({
        jsonrpc: '2.0',
        method: message.method,
        params: { uri, diagnostics: mergeDiagnostics(perServer) },
      }),
    )
  }

  /**
   * `tsserver/request` `[[id, command, args]]` -> vtsls -> `tsserver/response` `[[id, body]]`.
   * Always answers: a failed command is answered with `null`.
   */
  private forwardToTsserver(params: unknown): void {
    const call = Array.isArray(params) && Array.isArray(params[0]) ? params[0] : params
    if (!Array.isArray(call)) return
    const [requestId, command, args] = call as [number, string, unknown]
    void this.tsserver(command, args)
      .catch((error: unknown) => {
        this.handlers.log(`tsserver ${command} failed: ${messageOf(error)}`)
        return null
      })
      .then((body) => {
        if (!this.ended) this.sendTo('vue', { method: 'tsserver/response', params: [[requestId, body]] })
      })
  }
}
