// What the real vtsls answers to the requests that IDE-39 sends, with the capabilities that the
// UI's client announces (`codeFeatures`): completion with auto-import, definition as a link,
// usages, rename and info. Slow (a few seconds): it starts a TypeScript project.
import { LSPClient, type Transport } from '@codemirror/lsp-client'
import { Text } from '@codemirror/state'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { canonicalUri } from '../../src/main/language/documents'
import { createLanguageManager, type LanguageManager } from '../../src/main/language/manager'
import { launchSpec, resolveServerPaths } from '../../src/main/language/servers'
import { codeFeatures } from '../../src/renderer/src/editor/lsp/features'
import { definitionTargets, targetsOf } from '../../src/renderer/src/editor/lsp/definition'
import type {
  CompletionItem,
  CompletionList,
  Location,
  LocationLink,
  WorkspaceEdit,
} from '../../src/renderer/src/editor/lsp/types'

let root: string
let manager: LanguageManager
let client: LSPClient
/** The `initialize` request of the client: what it says it can do. */
let announced: unknown
const pids: number[] = []

const files: Record<string, string> = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext' } }),
  'src/counter.ts': [
    'export interface Counter {',
    '  label: string',
    '  total: number',
    '}',
    '',
    'export function formatCount(count: number): string {',
    '  return String(count)',
    '}',
    '',
    'export function useCounter(): Counter {',
    "  return { label: 'n', total: 0 }",
    '}',
    '',
  ].join('\n'),
  'src/main.ts': [
    "import { useCounter } from './counter'",
    '',
    'const counter = useCounter()',
    'formatC;',
    'counter.',
    '',
  ].join('\n'),
  // A global that is declared in a generated file, as Nuxt does for auto-imports.
  'generated/imports.d.ts': [
    'export {}',
    'declare global {',
    "  const useAutoCounter: typeof import('../src/counter')['useCounter']",
    '}',
    '',
  ].join('\n'),
  'src/page.ts': ['const counter = useAutoCounter()', 'String(counter)', ''].join('\n'),
}

const noActions = {
  goToDefinition: () => undefined,
  goBack: () => undefined,
  findUsages: () => undefined,
  rename: () => undefined,
}

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-vtsls-features-')))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  const paths = resolveServerPaths(resolve(__dirname, '../..'))
  let toClient: ((message: string) => void) | null = null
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
    sendMessage: ({ message }) => toClient?.(message),
    sendStatus: () => undefined,
  })
  await manager.start('p', 'typescript')

  const transport: Transport = {
    send: (message) => {
      const { method, params } = JSON.parse(message) as { method?: string; params?: unknown }
      if (method === 'initialize') announced = params
      manager.send('p', 'typescript', message)
    },
    subscribe: (handler) => {
      toClient = handler
    },
    unsubscribe: () => {
      toClient = null
    },
  }
  // The client of the UI, with what its extensions announce.
  client = new LSPClient({
    rootUri: pathToFileURL(root).href,
    timeout: 60_000,
    extensions: [{ clientCapabilities: { workspace: { configuration: true } } }, ...codeFeatures(noActions)],
  })
  client.connect(transport)
  await client.initializing
  for (const name of ['src/main.ts', 'src/page.ts']) {
    client.didOpen({
      uri: uriOf(name),
      languageId: 'typescript',
      version: 0,
      doc: Text.of((files[name] ?? '').split('\n')),
      getView: () => null,
    })
  }
}, 60_000)

afterAll(async () => {
  client.disconnect()
  await manager.stopAll()
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone, as it should be.
    }
  }
  rmSync(root, { recursive: true, force: true })
})

const uriOf = (name: string): string => pathToFileURL(join(root, name)).href
/**
 * One spelling for what vtsls and Node spell differently on Windows (`c%3A` and `C:`, `~` and
 * `%7E` in a short folder name), so that URIs can be compared.
 */
const same = canonicalUri
const at = (name: string, line: number, character: number) => ({
  textDocument: { uri: uriOf(name) },
  position: { line, character },
})

/** Line and character of the first `text` in a file. */
function find(name: string, text: string): { line: number; character: number } {
  const lines = (files[name] ?? '').split('\n')
  const line = lines.findIndex((each) => each.includes(text))
  return { line, character: (lines[line] ?? '').indexOf(text) }
}

async function completions(name: string, line: number, character: number, trigger?: string) {
  const answer = await client.request<object, CompletionItem[] | CompletionList | null>(
    'textDocument/completion',
    {
      ...at(name, line, character),
      context: trigger ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 },
    },
  )
  return Array.isArray(answer) ? answer : (answer?.items ?? [])
}

describe('what the client announces', () => {
  it('is what the code features need from the server', () => {
    const { capabilities } = announced as {
      capabilities: { textDocument: Record<string, Record<string, unknown>> }
    }

    expect(capabilities.textDocument['definition']).toMatchObject({ linkSupport: true })
    expect(capabilities.textDocument['completion']?.['completionItem']).toMatchObject({
      resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
      labelDetailsSupport: true,
      // A range, not one for inserting and one for replacing: the editor takes the first.
      insertReplaceSupport: false,
    })
  })
})

describe('completion', () => {
  it('lists the members of an object, each with the range that holds the dot', async () => {
    const items = await completions('src/main.ts', 4, 8, '.')

    expect(items.map(({ label }) => label)).toEqual(['label', 'total'])
    expect(items.map(({ filterText }) => filterText)).toEqual(['.label', '.total'])
    // The server replaces the dot too: the list must not use one range for all items.
    expect(items[0]?.textEdit).toEqual({
      range: { start: { line: 4, character: 7 }, end: { line: 4, character: 8 } },
      newText: '.label',
    })
  })

  it('adds the import only when the item is resolved', async () => {
    const items = await completions('src/main.ts', 3, 7)
    const item = items.find(({ label }) => label === 'formatCount')

    expect(item?.labelDetails?.description).toBe('./counter')
    expect(item?.additionalTextEdits).toBeUndefined()

    const resolved = await client.request<CompletionItem, CompletionItem>('completionItem/resolve', item ?? { label: '' })
    expect(resolved.additionalTextEdits).toEqual([
      {
        range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } },
        newText: 'formatCount, ',
      },
    ])
    expect(resolved.detail).toContain('function formatCount(count: number): string')
  })
})

describe('definition', () => {
  it('answers a link, whose selection range is the name and not the whole declaration', async () => {
    const answer = await client.request<object, LocationLink[]>(
      'textDocument/definition',
      at('src/main.ts', 2, find('src/main.ts', 'useCounter()').character + 2),
    )

    expect(answer).toHaveLength(1)
    expect(answer[0]).toMatchObject({
      targetRange: { start: { line: 9, character: 0 }, end: { line: 11, character: 1 } },
      targetSelectionRange: { start: { line: 9, character: 16 }, end: { line: 9, character: 26 } },
    })
    expect(same(answer[0]?.targetUri ?? '')).toBe(same(uriOf('src/counter.ts')))
    expect(targetsOf(answer).map(({ uri, range }) => ({ uri: same(uri), range }))).toEqual([
      {
        uri: same(uriOf('src/counter.ts')),
        range: { start: { line: 9, character: 16 }, end: { line: 9, character: 26 } },
      },
    ])
  })
})

describe('definition of an auto-import', () => {
  const ask = <Result>(method: string, params: object): Promise<Result> =>
    client.request<object, Result>(method, params)

  it('names the declaration file beside the source when asked plainly', async () => {
    const position = at('src/page.ts', 0, find('src/page.ts', 'useAutoCounter').character + 2).position
    const plain = targetsOf(
      await client.request<object, LocationLink[]>('textDocument/definition', {
        textDocument: { uri: uriOf('src/page.ts') },
        position,
      }),
    )

    expect(plain.map((target) => same(target.uri))).toContain(same(uriOf('generated/imports.d.ts')))
  })

  it('answers the source file only', async () => {
    const position = at('src/page.ts', 0, find('src/page.ts', 'useAutoCounter').character + 2).position
    const targets = await definitionTargets(ask, uriOf('src/page.ts'), position)

    expect(targets.map((target) => same(target.uri))).toEqual([same(uriOf('src/counter.ts'))])
  })

  it('stays in the declaration when there is no source to go to', async () => {
    const position = at('src/page.ts', 1, find('src/page.ts', 'String').character + 2).position
    const targets = await definitionTargets(ask, uriOf('src/page.ts'), position)

    // `String` is declared in the TypeScript library: a package declaration stays as it is.
    expect(targets.length).toBeGreaterThan(0)
    expect(targets.every((target) => target.uri.endsWith('.d.ts'))).toBe(true)
  })

  it('keeps an ordinary definition as it is', async () => {
    const position = at('src/main.ts', 2, find('src/main.ts', 'useCounter()').character + 2).position
    const targets = await definitionTargets(ask, uriOf('src/main.ts'), position)

    expect(targets.map((target) => same(target.uri))).toEqual([same(uriOf('src/counter.ts'))])
  })
})

describe('usages', () => {
  it('finds the declaration, the import and the call', async () => {
    const answer = await client.request<object, Location[]>('textDocument/references', {
      ...at('src/main.ts', 2, find('src/main.ts', 'useCounter()').character + 2),
      context: { includeDeclaration: true },
    })

    expect(
      answer
        .map(({ uri, range }) => `${uri.slice(uri.lastIndexOf('/') + 1)}:${range.start.line}:${range.start.character}`)
        .sort(),
    ).toEqual(['counter.ts:9:16', 'main.ts:0:9', 'main.ts:2:16'])
  })
})

describe('rename', () => {
  it('renames the declaration and every usage, also when asked at a usage of an import', async () => {
    const answer = await client.request<object, WorkspaceEdit>('textDocument/rename', {
      ...at('src/main.ts', 2, find('src/main.ts', 'useCounter()').character + 1),
      newName: 'makeCounter',
    })

    const edits = Object.entries(answer.changes ?? {}).map(([uri, list]) => [
      uri.slice(uri.lastIndexOf('/') + 1),
      list.map(({ newText }) => newText),
    ])
    // No `useCounter as makeCounter`: the alias preference of the server settings is off.
    expect(edits.sort()).toEqual([
      ['counter.ts', ['makeCounter']],
      ['main.ts', ['makeCounter', 'makeCounter']],
    ])
    expect(answer.documentChanges).toBeUndefined()
  })
})

describe('info on hover', () => {
  it('answers Markdown with the type as a code block', async () => {
    const answer = await client.request<object, { contents: { kind: string; value: string } | string }>(
      'textDocument/hover',
      at('src/main.ts', 2, find('src/main.ts', 'counter =').character + 1),
    )

    const text = typeof answer.contents === 'string' ? answer.contents : answer.contents.value
    expect(text).toContain('```typescript')
    expect(text).toContain('const counter: Counter')
  })
})

describe('the server', () => {
  it('runs on the TypeScript 6 of the app', async () => {
    const result = await client.request<object, { body?: { version?: string } }>(
      'workspace/executeCommand',
      { command: 'typescript.tsserverRequest', arguments: ['status', {}] },
    )

    expect(result.body?.version).toMatch(/^6\./)
  })
})

vi.setConfig({ testTimeout: 60_000 })
