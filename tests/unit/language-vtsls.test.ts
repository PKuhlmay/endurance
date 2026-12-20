// The real vtsls and tsserver, driven through the manager like the UI's client library does.
// Slow (a few seconds): it starts a TypeScript project.
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLanguageManager, type LanguageManager } from '../../src/main/language/manager'
import { launchSpec, resolveServerPaths } from '../../src/main/language/servers'
import type { LanguageMessage } from '../../src/shared/language'

interface Rpc {
  id?: number
  method?: string
  params?: { uri?: string; diagnostics?: { message: string }[] }
  result?: { body?: { version?: string } }
}

let root: string
let manager: LanguageManager | undefined
const messages: LanguageMessage[] = []
const pids: number[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-vtsls-')))
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext' } }),
  )
  messages.length = 0
})
afterEach(async () => {
  await manager?.stopAll()
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone, as it should be.
    }
  }
  pids.length = 0
  rmSync(root, { recursive: true, force: true })
})

const rpcs = (): Rpc[] => messages.map(({ message }) => JSON.parse(message) as Rpc)

describe('vtsls', () => {
  it('reports a type error, follows a change of the whole text, and runs on TypeScript 6', async () => {
    const paths = resolveServerPaths(resolve(__dirname, '../..'))
    manager = createLanguageManager({
      projectRoot: () => root,
      isTrusted: () => true,
      specFor: (server, projectRoot) => launchSpec(server, paths, projectRoot),
      environment: () => Promise.resolve({ PATH: process.env.PATH }),
      launch: (spec, env) => {
        const child = spawn(process.execPath, [spec.script, ...spec.args], {
          cwd: spec.cwd,
          env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
          stdio: 'pipe',
        })
        if (child.pid !== undefined) pids.push(child.pid)
        return child
      },
      sendMessage: (message) => messages.push(message),
      sendStatus: () => undefined,
    })
    const send = (message: object): void =>
      manager?.send('p', 'typescript', JSON.stringify({ jsonrpc: '2.0', ...message }))

    await manager.start('p', 'typescript')
    const rootUri = pathToFileURL(root).href
    send({
      id: 1,
      method: 'initialize',
      params: {
        processId: null,
        rootUri,
        capabilities: {
          workspace: { configuration: true },
          textDocument: { publishDiagnostics: { versionSupport: true } },
        },
      },
    })
    await vi.waitFor(() => expect(rpcs().some((rpc) => rpc.id === 1)).toBe(true), { timeout: 30_000 })
    send({ method: 'initialized', params: {} })

    const uri = pathToFileURL(join(root, 'a.ts')).href
    send({
      method: 'textDocument/didOpen',
      params: { textDocument: { uri, languageId: 'typescript', version: 0, text: "const x: number = 'a'\n" } },
    })
    const lastDiagnostics = (): string[] | undefined =>
      rpcs()
        .filter((rpc) => rpc.method === 'textDocument/publishDiagnostics' && rpc.params?.uri === uri)
        .at(-1)
        ?.params?.diagnostics?.map(({ message }) => message)
    await vi.waitFor(() => expect(lastDiagnostics()).toEqual(["Type 'string' is not assignable to type 'number'."]), {
      timeout: 30_000,
    })

    // The page sends the whole text for a short file. (The spike saw vtsls die on such a change
    // in one sequence with a `.vue` importer; this one does not trigger it, the range is
    // checked in language.test.ts.)
    send({
      method: 'textDocument/didChange',
      params: {
        textDocument: { uri, version: 1 },
        contentChanges: [{ text: "const x: number = 1\nconst y: string = 2\n" }],
      },
    })
    await vi.waitFor(() => expect(lastDiagnostics()).toEqual(["Type 'number' is not assignable to type 'string'."]), {
      timeout: 30_000,
    })

    // vtsls ships TypeScript 5.9; the settings of the main process make it use ours.
    send({
      id: 2,
      method: 'workspace/executeCommand',
      params: { command: 'typescript.tsserverRequest', arguments: ['status', {}] },
    })
    await vi.waitFor(() => expect(rpcs().find((rpc) => rpc.id === 2)?.result?.body?.version).toBe('6.0.3'), {
      timeout: 30_000,
    })
  }, 90_000)
})
