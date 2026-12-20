// The real some-sass-language-server, driven through the manager like the UI's client does, on a
// small Nuxt-like project. Slow (a second or two per test): every test starts the server.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalUri } from '../../src/main/language/documents'
import { createLanguageManager, type LanguageManager } from '../../src/main/language/manager'
import { createWatchedFilesForwarder } from '../../src/main/language/scss'
import { launchSpec, resolveServerPaths } from '../../src/main/language/servers'
import type { LanguageMessage } from '../../src/shared/language'
import { onWindows } from './mac-only'

interface Position {
  line: number
  character: number
}

interface Rpc {
  id?: number
  method?: string
  params?: { uri?: string; diagnostics?: { message: string; severity?: number; tags?: number[] }[] }
  result?: unknown
  error?: { message: string }
}

interface Location {
  uri: string
  range: { start: Position }
}

const wait = { timeout: 20_000, interval: 50 }

const files = {
  'app/assets/scss/_vars.scss': [
    '// Colours',
    '/// The brand colour.',
    '/// @type Color',
    '$primary: #336699;',
    '$gap: 8px;',
    '/// @deprecated Use $primary instead.',
    '$old: #123456;',
    '',
    '@mixin card($pad: 4px) {',
    '  padding: $pad;',
    '}',
    '',
    '@function double($n) {',
    '  @return $n * 2;',
    '}',
    '',
  ].join('\n'),
  // Only a way in: what `~/assets/scss/index` hands on comes from `vars` by `@forward`.
  'app/assets/scss/_index.scss': '@forward "vars";\n',
  // A second `_vars` with a variable of its own. Without the aliases the server still "finds"
  // a file by the name `vars`, but the first one: only `$only-other` tells the two apart.
  'app/other/_vars.scss': '$primary: red;\n$only-other: 1px;\n',
  'app/other/_index.scss': '@forward "vars";\n',
  'app/components/Foo.scss': [
    '@use "~/assets/scss/index" as v;',
    '@use "~/other/index" as o;',
    '',
    '.a {',
    '  color: v.$primary;',
    '  @include v.card;',
    '  margin: v.double(2);',
    '  padding: o.$only-other;',
    '  colr: red;',
    '  background: v.$old;',
    '}',
    '',
  ].join('\n'),
  'app/components/Baz.scss': ['@use "@/other/vars" as w;', '', '.b {', '  color: w.$only-other;', '}', ''].join('\n'),
  'app/components/Bar.sass': ['@use "~/other/vars" as o', '', '.c', '  color: o.$only-other', '  colr: red', ''].join('\n'),
  'app/plain.css': '.d {\n  colr: red;\n}\n',
}

let root: string
let manager: LanguageManager | undefined
const messages: LanguageMessage[] = []
const pids: number[] = []
let nextId = 1

beforeEach(() => {
  // The long name: the server answers with real paths, not with 8.3 short names (RUNNER~1).
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-somesass-')))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  messages.length = 0
  nextId = 1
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
const uriOf = (name: string): string => pathToFileURL(join(root, name)).href

function send(message: object): void {
  manager?.send('p', 'scss', JSON.stringify({ jsonrpc: '2.0', ...message }))
}

async function request(method: string, params: object): Promise<unknown> {
  const id = nextId++
  send({ id, method, params })
  await vi.waitFor(() => expect(rpcs().some((rpc) => rpc.id === id)).toBe(true), wait)
  const answer = rpcs().find((rpc) => rpc.id === id)
  if (answer?.error) throw new Error(answer.error.message)
  return answer?.result
}

/** Starts the server on the project like the UI does: `initialize`, then `initialized`. */
async function startServer(): Promise<void> {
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
  await manager.start('p', 'scss')
  await request('initialize', {
    processId: null,
    rootUri: pathToFileURL(root).href,
    capabilities: {
      workspace: { configuration: true },
      textDocument: { publishDiagnostics: { versionSupport: true } },
    },
  })
  send({ method: 'initialized', params: {} })
}

function open(name: string, languageId: string, text?: string): string {
  const uri = uriOf(name)
  send({
    method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId, version: 1, text: text ?? files[name as keyof typeof files] } },
  })
  return uri
}

const lastDiagnostics = (uri: string): { message: string; tags?: number[] }[] | undefined =>
  rpcs()
    .filter((rpc) => rpc.method === 'textDocument/publishDiagnostics' && rpc.params?.uri === uri)
    .at(-1)?.params?.diagnostics

async function definitionAt(uri: string, position: Position): Promise<Location[]> {
  const found = (await request('textDocument/definition', {
    textDocument: { uri },
    position,
  })) as Location | Location[] | null
  // The server writes a Windows drive as "c%3A"; the answers are compared as the app spells it.
  return found === null ? [] : [found].flat().map((place) => ({ ...place, uri: canonicalUri(place.uri) }))
}

/** What the server offers at a place, by label. */
async function completionAt(uri: string, position: Position): Promise<string[]> {
  const found = (await request('textDocument/completion', { textDocument: { uri }, position })) as
    | { items: { label: string }[] }
    | { label: string }[]
    | null
  const items = Array.isArray(found) ? found : (found?.items ?? [])
  return items.map(({ label }) => label)
}

describe('some-sass-language-server', { timeout: 60_000 }, () => {
  it('reports an unknown property in .scss, .sass and .css files', async () => {
    await startServer()

    const scss = open('app/components/Foo.scss', 'scss')
    const sass = open('app/components/Bar.sass', 'sass')
    const css = open('app/plain.css', 'css')

    for (const uri of [scss, sass, css]) {
      await vi.waitFor(
        () => expect(lastDiagnostics(uri)?.map(({ message }) => message)).toContain("Unknown property: 'colr'"),
        wait,
      )
    }
  })

  it('marks what @deprecated says is deprecated, also through a @use namespace', async () => {
    await startServer()

    const uri = open('app/components/Foo.scss', 'scss')

    await vi.waitFor(() => {
      const deprecated = lastDiagnostics(uri)?.filter(({ tags }) => tags?.includes(2)) ?? []
      expect(deprecated.map(({ message }) => message)).toEqual([expect.stringContaining('Use $primary instead')])
    }, wait)
  })

  it.skipIf(onWindows)('finds a variable, a mixin and a function across @use, @forward and the ~/ alias (not on Windows: the server finds no target file, not diagnosed)', async () => {
    await startServer()
    const uri = open('app/components/Foo.scss', 'scss')
    const assets = canonicalUri(uriOf('app/assets/scss/_vars.scss'))
    const other = canonicalUri(uriOf('app/other/_vars.scss'))

    // Lines are those of the declarations, counted from 0. The index scan runs on
    // `initialized`, so the first answers may come before it is done.
    const jump = async (position: Position): Promise<string> => {
      const [first] = await definitionAt(uri, position)
      const file = { [assets]: 'assets', [other]: 'other' }[first?.uri ?? ''] ?? String(first?.uri)
      return `${file}:${String(first?.range.start.line)}`
    }
    await vi.waitFor(async () => expect(await jump({ line: 4, character: 13 })).toBe('assets:3'), wait)
    expect(await jump({ line: 5, character: 14 })).toBe('assets:8')
    expect(await jump({ line: 6, character: 14 })).toBe('assets:12')
    // Two files are called `vars`: it takes the one that `~/other/index` forwards.
    expect(await jump({ line: 7, character: 16 })).toBe('other:1')
  })

  it('resolves the @/ alias, and works in the indented syntax', async () => {
    await startServer()
    const aliased = open('app/components/Baz.scss', 'scss')
    const indented = open('app/components/Bar.sass', 'sass')
    const other = canonicalUri(uriOf('app/other/_vars.scss'))

    await vi.waitFor(
      async () => expect((await definitionAt(aliased, { line: 3, character: 14 }))[0]?.uri).toBe(other),
      wait,
    )
    expect(await definitionAt(indented, { line: 3, character: 14 })).toEqual([
      expect.objectContaining({
        uri: other,
        range: expect.objectContaining({ start: { line: 1, character: 0 } }) as unknown,
      }),
    ])
  })

  it('completes the variables behind a namespace, and CSS properties', async () => {
    await startServer()
    const uri = open('app/components/Foo.scss', 'scss')

    await vi.waitFor(async () => {
      const behindNamespace = await completionAt(uri, { line: 4, character: 12 })
      expect(behindNamespace).toEqual(expect.arrayContaining(['$primary', '$gap', 'double']))
    }, wait)
    expect(await completionAt(uri, { line: 5, character: 13 })).toContain('card')
    // Behind the other namespace: what that file has, not what the project has.
    expect(await completionAt(uri, { line: 7, character: 14 })).toEqual(['$primary', '$only-other'])
    expect(await completionAt(open('app/plain.css', 'css'), { line: 1, character: 3 })).toContain('color')
  })

  it.skipIf(onWindows)('learns of files that changed on disk only from the forwarded events (not on Windows: the server ignores the events, not diagnosed)', async () => {
    await startServer()
    // `$` offers every variable of the project; `v.$` those of the file behind the namespace.
    const uri = open(
      'app/components/Foo.scss',
      'scss',
      '@use "~/assets/scss/index" as v;\n.a {\n  color: v.$\n  margin: $\n}\n',
    )
    const behindNamespace = (): Promise<string[]> => completionAt(uri, { line: 2, character: 12 })
    const anywhere = (): Promise<string[]> => completionAt(uri, { line: 3, character: 11 })
    await vi.waitFor(async () => expect(await behindNamespace()).toContain('$gap'), wait)
    const forwarder = createWatchedFilesForwarder({
      isActive: () => true,
      projectRoot: () => root,
      isOpen: (projectId, fileUri) => manager?.isOpen(projectId, 'scss', fileUri) ?? false,
      send: (projectId, changes) =>
        manager?.notify(projectId, 'scss', 'workspace/didChangeWatchedFiles', { changes }),
      delayMs: 10,
    })

    // A new file, and a partial that no editor has open, which now says something else.
    writeFileSync(join(root, 'app/assets/scss/extra.scss'), '$extra: 1px;\n')
    writeFileSync(
      join(root, 'app/assets/scss/_vars.scss'),
      files['app/assets/scss/_vars.scss'].replace('$gap: 8px;', '$gutter: 8px;'),
    )
    // Nothing in the server watches the disk.
    expect(await anywhere()).not.toContain('$extra')
    expect(await behindNamespace()).toContain('$gap')

    forwarder.onPath('p', 'app/assets/scss/extra.scss')
    forwarder.onPath('p', 'app/assets/scss/_vars.scss')
    await vi.waitFor(async () => expect(await anywhere()).toContain('$extra'), wait)
    await vi.waitFor(async () => {
      const names = await behindNamespace()
      expect(names).toContain('$gutter')
      expect(names).not.toContain('$gap')
    }, wait)

    // A file that is gone is forgotten.
    unlinkSync(join(root, 'app/assets/scss/extra.scss'))
    forwarder.onPath('p', 'app/assets/scss/extra.scss')
    await vi.waitFor(async () => expect(await anywhere()).not.toContain('$extra'), wait)
    forwarder.close()
  })
})
