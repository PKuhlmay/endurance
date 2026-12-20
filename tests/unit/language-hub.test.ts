// The hub of the TypeScript and the Vue server against stand-ins that are real child processes
// (`fake-pair-server.mts`): what it sends to whom, in which order, and what it makes of the
// answers. The real servers are in language-vue.test.ts.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HubOptions } from '../../src/main/language/hub'
import type { ServerPaths } from '../../src/main/language/servers'
import { LanguageClient, uriOf } from './language-client'
import { onWindows } from './mac-only'

const fakeServer = resolve(__dirname, 'fake-pair-server.mts')
const paths: ServerPaths = {
  vtslsBin: fakeServer,
  somesassBin: fakeServer,
  pyrightBin: fakeServer,
  vueServerBin: fakeServer,
  pluginLocation: '/app',
  tsdk: '/ts/lib',
}

let root: string
let client: LanguageClient

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-hub-')))
})
afterEach(async () => {
  await client.stop()
  rmSync(root, { recursive: true, force: true })
})

/** A client whose servers are the stand-ins; `env` is what the stand-ins are told. */
async function started(env: Record<string, string> = {}, hub?: HubOptions): Promise<LanguageClient> {
  client = new LanguageClient(root, paths, {
    childEnv: (label) => ({ FAKE_ROLE: label, ...env }),
    delayMs: 50,
    hub,
  })
  await client.start()
  return client
}

const page = (): string => join(root, 'page.vue')
const script = (): string => join(root, 'main.ts')
const eventNames = (): string[] => client.events().map(({ name }) => name)
const zero = { line: 0, character: 0 }

describe('the Vue server of the hub', () => {
  it('starts with the first .vue file, and never for a .ts file', async () => {
    await started()
    client.open(script(), 'typescript', 'export {}\n')
    await vi.waitFor(() => expect(eventNames()).toContain('typescript-open'))
    // Long enough for a Vue server that was started too early (the stand-in tsserver needs
    // about 200 ms to tell its version) to be there.
    await new Promise((done) => setTimeout(done, 600))
    expect(client.started.map(({ label }) => label)).toEqual(['typescript'])

    client.open(page(), 'vue', '<template />\n')

    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))
    expect(client.started.map(({ label }) => label)).toEqual(['typescript', 'vue'])
  })

  it('knows the file in vtsls first, waits for tsserver, then initializes and opens', async () => {
    await started()

    client.open(page(), 'vue', '<template />\n')

    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))
    // The stand-in tsserver says its version at the third question: the Vue server may not
    // exist before that, and has the file only after it was initialized.
    expect(eventNames().slice(0, 7)).toEqual([
      'typescript-initialize',
      'typescript-open',
      'typescript-status',
      'typescript-status',
      'typescript-status',
      'vue-initialize',
      'vue-open',
    ])
  })

  it('answers every request of the Vue server for tsserver, with null for a failed or empty one', async () => {
    await started()

    client.open(page(), 'vue', '<template />\n')

    await vi.waitFor(() => expect(eventNames()).toEqual(expect.arrayContaining(['vue-response-7', 'vue-response-8', 'vue-response-9'])))
    const detail = (name: string): unknown => client.events().find((event) => event.name === name)?.detail
    expect(detail('vue-response-7')).toBeNull()
    expect(detail('vue-response-8')).toBeNull()
    expect(detail('vue-response-9')).toEqual({ echoed: ['echo', { a: 1 }] })
  })

  it('shows the diagnostics of both servers together, each list replacing its own', async () => {
    await started()
    client.open(page(), 'vue', '<template />\n')
    await vi.waitFor(() => expect(client.problems(page())).toEqual(['typescript one', 'vue one']))

    // Only the Vue server publishes again: what vtsls said before must stay.
    client.change(page(), '<template>x</template>\n')

    await vi.waitFor(() => expect(client.problems(page())).toEqual(['typescript one', 'vue two']))
    // No `version`: the two servers number the file on their own.
    expect(JSON.stringify(client.received.filter((message) => message.method === 'textDocument/publishDiagnostics'))).not.toContain('"version"')
  })
})

describe('requests for a .vue file', () => {
  const textDocument = (): { uri: string } => ({ uri: uriOf(page()) })

  async function open(env: Record<string, string> = {}): Promise<void> {
    await started(env)
    client.open(page(), 'vue', '<template />\n')
    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))
  }

  it('puts the completions of both servers in one list, with their defaults in the items', async () => {
    await open()

    const answer = await client.ask<{ isIncomplete: boolean; items: object[] }>('textDocument/completion', {
      textDocument: textDocument(),
      position: zero,
    })

    expect(answer.isIncomplete).toBe(true)
    expect(answer.items).toEqual([
      {
        label: 'typescript-item',
        commitCharacters: ['.'],
        textEdit: { range: { start: zero, end: zero }, newText: 'typescript-item' },
        data: { from: 'typescript' },
      },
      {
        label: 'vue-item',
        insertTextFormat: 2,
        commitCharacters: ['>'],
        data: { enduranceServer: 'vue', data: { from: 'vue' } },
      },
    ])
  })

  it('sends an item back to the server that made it', async () => {
    await open()
    const { items } = await client.ask<{ items: { label: string }[] }>('textDocument/completion', {
      textDocument: textDocument(),
      position: zero,
    })

    const fromVue = await client.ask<{ detail: string; data: unknown }>('completionItem/resolve', items[1])
    const fromTypescript = await client.ask<{ detail: string; data: unknown }>('completionItem/resolve', items[0])

    // The Vue server gets its own `data` back, without the hub's wrapping.
    expect(fromVue).toMatchObject({ detail: 'resolved by vue', data: { from: 'vue' } })
    expect(fromTypescript).toMatchObject({ detail: 'resolved by typescript', data: { from: 'typescript' } })
  })

  it('merges a rename, and fails it as a whole if one server fails', async () => {
    await open()
    const params = { textDocument: textDocument(), position: zero, newName: 'x' }

    const edit = await client.ask('textDocument/rename', params)

    // The servers spell the file their own way; the hub spells it as Node does (on Windows: as
    // the app does, with the drive in capitals and every `@` escaped).
    expect(edit).toEqual({
      changes: {
        [onWindows ? 'file:///C:/a%40b.ts' : 'file:///a@b.ts']: [
          { range: { start: zero, end: zero }, newText: 'typescript' },
          { range: { start: zero, end: zero }, newText: 'vue' },
        ],
      },
    })
    await client.stop()
    await open({ FAKE_VUE_RENAME_FAILS: '1' })
    await expect(client.ask('textDocument/rename', params)).rejects.toThrow('the Vue server cannot rename')
  })

  it('puts both infos one below the other', async () => {
    await open()

    const hover = await client.ask<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: textDocument(),
      position: zero,
    })

    expect(hover.contents.value).toBe('hover of typescript\n\n---\n\nhover of vue')
  })

  it('asks only vtsls for a .ts file, and passes its answer as it is', async () => {
    await open()
    client.open(script(), 'typescript', 'export {}\n')

    const hover = await client.ask('textDocument/hover', { textDocument: { uri: uriOf(script()) }, position: zero })

    expect(hover).toEqual({ contents: { kind: 'markdown', value: 'hover of typescript' } })
  })

  it('passes a cancel on to both servers, and only to vtsls for a .ts file', async () => {
    await open()
    client.open(script(), 'typescript', 'export {}\n')
    const cancels = (name: string): number => eventNames().filter((each) => each === name).length
    // The stand-ins never answer a request for references; the test gives up on it itself.
    const forVue = client.peekId()
    const waitingForVue = client.request('textDocument/references', { textDocument: textDocument(), position: zero }, 300)
    waitingForVue.catch(() => undefined)

    client.notify('$/cancelRequest', { id: forVue })

    await vi.waitFor(() => expect([cancels('typescript-cancel'), cancels('vue-cancel')]).toEqual([1, 1]))
    const forTypescript = client.peekId()
    const waitingForTypescript = client.request(
      'textDocument/references',
      { textDocument: { uri: uriOf(script()) }, position: zero },
      300,
    )
    waitingForTypescript.catch(() => undefined)
    client.notify('$/cancelRequest', { id: forTypescript })
    await vi.waitFor(() => expect(cancels('typescript-cancel')).toBe(2))
    expect(cancels('vue-cancel')).toBe(1)
  })
})

describe('requests that get no answer (IDE-147)', () => {
  const references = (uri: string) => ({ textDocument: { uri }, position: zero })

  it('gives up on a request of the hub that is not answered, and answers the page with an error', async () => {
    await started({}, { requestTimeoutMs: 200 })
    client.open(page(), 'vue', '<template />\n')
    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))

    // The stand-ins never answer a request for references.
    await expect(client.request('textDocument/references', references(uriOf(page())), 3000)).rejects.toThrow(
      /timed out/,
    )
  })

  it('ends the pair, instead of waiting for ever, when tsserver never says it is ready', async () => {
    await started({ FAKE_TS_SILENT: '1' }, { requestTimeoutMs: 100, tsserverReadyTimeoutMs: 500 })

    client.open(page(), 'vue', '<template />\n')

    await vi.waitFor(() => expect(client.statuses[0]?.reason).toContain('did not become ready'), {
      timeout: 4000,
      interval: 50,
    })
    expect(client.statuses[0]?.state).toBe('restarting')
  })

  it('answers the requests of the page that were open when vtsls ended', async () => {
    await started()
    client.open(page(), 'vue', '<template />\n')
    client.open(script(), 'typescript', 'export {}\n')
    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))
    const forVue = client.request('textDocument/references', references(uriOf(page())), 2500)
    const forTypescript = client.request('textDocument/references', references(uriOf(script())), 2500)
    const failures = Promise.allSettled([forVue, forTypescript])

    client.notify('fake/crash', null)

    const [vue, typescript] = await failures
    expect(vue).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('ended') as string } })
    expect(typescript).toMatchObject({
      status: 'rejected',
      reason: { message: expect.stringContaining('ended') as string },
    })
  })

  it('uses the answer of the server that has one when the other fails', async () => {
    await started({ FAKE_VUE_HOVER_FAILS: '1' })
    client.open(page(), 'vue', '<template />\n')
    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))

    const hover = await client.ask<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: { uri: uriOf(page()) },
      position: zero,
    })

    expect(hover.contents.value).toBe('hover of typescript')
  })
})

describe('the end of the pair', () => {
  it('ends both and starts both again when the Vue server ends', async () => {
    await started({ FAKE_VUE_EXIT_ON_OPEN: '1' })

    client.open(page(), 'vue', '<template />\n')

    await vi.waitFor(() =>
      expect(client.statuses.map(({ state, generation }) => `${state} ${generation}`)).toEqual(['restarting 1', 'running 2']),
    )
    expect(client.started.map(({ label }) => label)).toEqual(['typescript', 'vue', 'typescript'])
    await vi.waitFor(() => expect(client.alive('typescript')).toHaveLength(1))
    expect(client.alive('vue')).toHaveLength(0)
  })

  it('ends the Vue server too when vtsls ends', async () => {
    await started()
    client.open(page(), 'vue', '<template />\n')
    await vi.waitFor(() => expect(eventNames()).toContain('vue-open'))
    const [vue = 0] = client.alive('vue')

    client.notify('fake/crash', null)

    await vi.waitFor(() => expect(client.alive('vue')).not.toContain(vue))
    await vi.waitFor(() => expect(client.statuses.at(-1)).toMatchObject({ state: 'running', generation: 2 }))
  })
})
