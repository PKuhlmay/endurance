// The UI's side of a language server, for the tests of the main process: JSON-RPC messages
// through the manager, as the LSP client of the page sends and gets them. No UI library, so a
// test says exactly what the editor says.
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, vi } from 'vitest'
import type { HubOptions } from '../../src/main/language/hub'
import { createLanguageManager, type LanguageManager } from '../../src/main/language/manager'
import { launchSpec, type LaunchSpec, type ServerPaths } from '../../src/main/language/servers'
import { UtilityServer, type UtilityRuntime } from '../../src/main/language/utility-process'
import type { LanguageServerId, LanguageServerStatus } from '../../src/shared/language'

/** The program every script server runs through in the app, and the Node flag that refuses `fork`. */
export const serverHost = resolve(__dirname, '../../src/main/language/server-host.ts')
const refuseFork = pathToFileURL(resolve(__dirname, 'refuse-fork.mjs')).href

/**
 * What the app has in `utilityProcess.fork`, made of a Node process: the host with `fork` refused
 * as in the packaged app, so that a server that still forks tsserver by itself cannot start it.
 */
export const hostRuntime = (onStart: (pid: number) => void): UtilityRuntime => ({
  fork: (module, args, options) => {
    const child = spawn(process.execPath, ['--import', refuseFork, module, ...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: 'pipe',
    })
    if (child.pid !== undefined) onStart(child.pid)
    return child
  },
  host: serverHost,
  platform: process.platform,
})

export interface Rpc {
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

export interface Position {
  line: number
  character: number
}

export interface Range {
  start: Position
  end: Position
}

export interface TextEdit {
  range: Range
  newText: string
}

export interface StartedProcess {
  label: string
  pid: number
}

/** What the page's client announces; `linkSupport` is what the editor asks for. */
const capabilities = {
  workspace: { configuration: true },
  textDocument: {
    publishDiagnostics: { versionSupport: true },
    definition: { linkSupport: true },
    completion: { completionItem: { resolveSupport: { properties: ['documentation', 'detail'] } } },
    hover: { contentFormat: ['markdown', 'plaintext'] },
  },
}

export const uriOf = (path: string): string => pathToFileURL(path).href

export class LanguageClient {
  readonly manager: LanguageManager
  /** Everything the server sent, oldest first. */
  readonly received: Rpc[] = []
  readonly statuses: LanguageServerStatus[] = []
  /** Every process that was started, oldest first. */
  readonly started: StartedProcess[] = []
  private nextId = 1
  private readonly server: LanguageServerId
  private readonly projectId = 'p'
  private readonly texts = new Map<string, string>()

  constructor(
    readonly root: string,
    paths: ServerPaths,
    options: {
      /** Another script for a process, for a stand-in server. */
      specFor?: (spec: LaunchSpec) => LaunchSpec
      /** What a process gets besides the environment of the user, by its label. */
      childEnv?: (label: string) => Record<string, string>
      delayMs?: number
      /** The server to talk to; the label of its process is the same. */
      server?: LanguageServerId
      /** The times that the hub of a pair waits, for tests that do not want to wait 30 s. */
      hub?: HubOptions
      /** Start the servers as the app does: through the server host, over a pipe (IDE-140). */
      viaHost?: boolean
    } = {},
  ) {
    this.server = options.server ?? 'typescript'
    this.manager = createLanguageManager({
      projectRoot: () => root,
      isTrusted: () => true,
      specFor: async (server, projectRoot) => {
        const spec = await launchSpec(server, paths, projectRoot)
        const { companion } = spec
        if (!options.specFor || !companion) return spec
        return { ...options.specFor(spec), companion: options.specFor(companion) }
      },
      environment: () => Promise.resolve({ PATH: process.env.PATH }),
      launch: (spec, env) => {
        if (options.viaHost) {
          const onStart = (pid: number): number => this.started.push({ label: spec.label, pid })
          return new UtilityServer(spec, { ...env, ...options.childEnv?.(spec.label) }, hostRuntime(onStart))
        }
        const child = spawn(process.execPath, [spec.script, ...spec.args], {
          cwd: spec.cwd,
          env: { ...env, ELECTRON_RUN_AS_NODE: '1', ...options.childEnv?.(spec.label) },
          stdio: 'pipe',
        })
        if (child.pid !== undefined) this.started.push({ label: spec.label, pid: child.pid })
        return child
      },
      sendMessage: ({ message }) => this.received.push(JSON.parse(message) as Rpc),
      sendStatus: (status) => this.statuses.push(status),
      policy: { maxCrashes: 3, windowMs: 60_000, delayMs: options.delayMs ?? 100 },
      hub: options.hub,
    })
  }

  /** The processes of this label that still run. */
  alive(label: string): number[] {
    return this.started
      .filter((each) => each.label === label)
      .map(({ pid }) => pid)
      .filter((pid) => {
        try {
          process.kill(pid, 0)
          return true
        } catch {
          return false
        }
      })
  }

  /** Starts the server and initializes it, as the client of the page does. */
  async start(): Promise<Rpc> {
    await this.manager.start('p', this.server)
    return this.initialize()
  }

  /** `initialize` for the process that runs now: a new process starts over, so does the UI. */
  async initialize(): Promise<Rpc> {
    const answer = await this.request('initialize', {
      processId: null,
      rootUri: uriOf(this.root),
      capabilities,
    })
    this.notify('initialized', {})
    return answer
  }

  /** The id that the next request gets. */
  peekId(): number {
    return this.nextId
  }

  notify(method: string, params: unknown): void {
    this.manager.send(this.projectId, this.server, JSON.stringify({ jsonrpc: '2.0', method, params }))
  }

  /** Sends a request and waits for the answer; an error answer is a rejection. */
  async request(method: string, params: unknown, timeoutMs = 60_000): Promise<Rpc> {
    const id = this.nextId++
    this.manager.send(this.projectId, this.server, JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    let answer: Rpc | undefined
    await vi.waitFor(
      () => {
        answer = this.received.find((message) => message.id === id && message.method === undefined)
        expect(answer, `no answer to ${method}`).toBeDefined()
      },
      { timeout: timeoutMs, interval: 20 },
    )
    if (answer?.error) throw new Error(answer.error.message)
    return answer ?? {}
  }

  /** The `result` of a request. */
  async ask<T = unknown>(method: string, params: unknown): Promise<T> {
    return (await this.request(method, params)).result as T
  }

  open(path: string, languageId: string, text: string): void {
    this.texts.set(path, text)
    this.notify('textDocument/didOpen', {
      textDocument: { uri: uriOf(path), languageId, version: 1, text },
    })
  }

  /** Replaces the whole text, as the page does for a short file. */
  change(path: string, text: string): void {
    this.texts.set(path, text)
    this.notify('textDocument/didChange', {
      textDocument: { uri: uriOf(path), version: 2 },
      contentChanges: [{ text }],
    })
  }

  close(path: string): void {
    this.notify('textDocument/didClose', { textDocument: { uri: uriOf(path) } })
  }

  /** The messages of one file in the latest list of diagnostics, or undefined if none came. */
  problems(path: string): string[] | undefined {
    const published = this.received
      .filter(
        (message) =>
          message.method === 'textDocument/publishDiagnostics' &&
          (message.params as { uri: string }).uri === uriOf(path),
      )
      .at(-1)
    return (published?.params as { diagnostics: { message: string }[] } | undefined)?.diagnostics.map(
      ({ message }) => message,
    )
  }

  /** What a stand-in server logged (`fake-pair-server.mts`), in the order it reached the UI. */
  events(): { name: string; detail: unknown }[] {
    return this.received.flatMap((message) => {
      const params = message.params as { uri?: string; diagnostics?: { message: string }[] } | undefined
      if (message.method !== 'textDocument/publishDiagnostics' || !params?.uri?.startsWith('file:///log/')) return []
      return [
        {
          name: params.uri.slice('file:///log/'.length),
          detail: JSON.parse(params.diagnostics?.[0]?.message ?? 'null') as unknown,
        },
      ]
    })
  }

  /** The position of `needle` in the text of an open file, `offset` characters into it. */
  at(path: string, needle: string, offset = 0): Position {
    const text = this.texts.get(path) ?? ''
    const index = text.indexOf(needle)
    if (index < 0) throw new Error(`"${needle}" is not in ${path}`)
    return positionIn(text, index + offset)
  }

  async stop(): Promise<void> {
    await this.manager.stopAll()
    for (const pid of this.alive(this.server).concat(this.alive('vue'))) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Gone, as it should be.
      }
    }
  }
}

export function positionIn(text: string, index: number): Position {
  const before = text.slice(0, index).split('\n')
  return { line: before.length - 1, character: before.at(-1)?.length ?? 0 }
}

/** The text with edits applied, the way an editor does: all ranges refer to the old text. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  const lines = text.split('\n')
  const offset = ({ line, character }: Position): number =>
    lines.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0) + character
  return [...edits]
    .sort((a, b) => offset(b.range.start) - offset(a.range.start))
    .reduce(
      (result, edit) =>
        result.slice(0, offset(edit.range.start)) + edit.newText + result.slice(offset(edit.range.end)),
      text,
    )
}
