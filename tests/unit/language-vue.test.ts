// The Vue server beside vtsls, both real, behind the hub: what the UI's client gets for `.vue`
// files at the JSON-RPC level, and how the pair starts and ends. Slow (it starts two servers).
// The checks are those of the stage-0 editor probe, asked of the main process instead of the page.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalUri } from '../../src/main/language/documents'
import { resolveServerPaths } from '../../src/main/language/servers'
import { appVue, counterDisplayVue, useCounterTs, writeVueProject } from '../vue-project'
import { LanguageClient, applyEdits, uriOf, type Position, type Range, type TextEdit } from './language-client'

const paths = resolveServerPaths(resolve(__dirname, '../..'))

const scriptError = "Type 'string' is not assignable to type 'number'."
const templateError =
  "Property 'missingField' does not exist on type '{ total: number; label: string; }'."
const compilerError = 'Element is missing end tag.'

let root: string
let client: LanguageClient

const file = (name: string): string => join(root, name)
const app = (): string => file('src/App.vue')
const display = (): string => file('src/components/CounterDisplay.vue')
const counter = (): string => file('src/composables/useCounter.ts')

let box: string
const createProject = (): void => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-vue-')))
  // A name with a space, brackets, `@`, `+` and an umlaut: the servers spell such a path their
  // own way, and the answers still have to match the files that the editor has.
  root = join(box, 'dëmo (1) @b+c')
  writeVueProject(root)
}
const removeProject = async (): Promise<void> => {
  await client.stop()
  rmSync(box, { recursive: true, force: true })
}

const poll = <T>(read: () => T, expected: T): Promise<void> =>
  vi.waitFor(() => expect(read()).toEqual(expected), { timeout: 60_000, interval: 50 })

describe('diagnostics', () => {
  beforeEach(createProject)
  afterEach(removeProject)

  it('shows type errors of script and template, keeps them beside a compiler error, and clears them', async () => {
    client = new LanguageClient(root, paths)
    await client.start()
    const broken = appVue
      .replace('function describe', "const wrong: number = 'text'\nvoid wrong\n\nfunction describe")
      .replace('</footer>', '{{ counter.missingField }}</footer>')

    client.open(app(), 'vue', broken)
    await vi.waitFor(() => expect(client.problems(app())?.toSorted()).toEqual([scriptError, templateError].toSorted()), {
      timeout: 60_000,
    })

    // The compiler error is the Vue server's; it must not erase what vtsls reported.
    client.change(app(), broken.replace('{{ counter.missingField }}</footer>', '</footer>\n  <div>'))
    await vi.waitFor(() => expect(client.problems(app())).toContain(compilerError), { timeout: 60_000 })
    expect(client.problems(app())).toContain(scriptError)

    client.change(app(), appVue)
    await poll(() => client.problems(app()), [])
  }, 120_000)

  it('updates an open .vue file after an unsaved change in an imported .ts file', async () => {
    client = new LanguageClient(root, paths)
    await client.start()
    client.open(app(), 'vue', appVue)
    client.open(counter(), 'typescript', useCounterTs)
    await poll(() => client.problems(app()), [])

    client.change(counter(), useCounterTs.replace('  label: string\n', '  title: string\n'))

    await poll(() => client.problems(app()), [
      "Property 'label' does not exist on type '{ total: number; title: string; }'.",
    ])
  }, 120_000)
})

describe('the process pair', () => {
  beforeEach(createProject)
  afterEach(removeProject)

  it('runs the Vue server only once a .vue file is open, and ends both with the project', async () => {
    client = new LanguageClient(root, paths)
    await client.start()
    client.open(counter(), 'typescript', useCounterTs.replace('number', 'string'))
    await vi.waitFor(() => expect(client.problems(counter())?.length).toBeGreaterThan(0), { timeout: 60_000 })
    expect(client.alive('typescript')).toHaveLength(1)
    expect(client.alive('vue')).toHaveLength(0)

    client.open(app(), 'vue', appVue)
    await vi.waitFor(() => expect(client.alive('vue')).toHaveLength(1), { timeout: 60_000 })
    // The file uses what the .ts file now declares as strings: the errors are vtsls's.
    await vi.waitFor(() => expect(client.problems(app())?.length).toBeGreaterThan(0), { timeout: 60_000 })

    await client.manager.stopProject('p')
    expect(client.alive('typescript')).toHaveLength(0)
    expect(client.alive('vue')).toHaveLength(0)
  }, 120_000)

  it('starts both again when the Vue server ends, and when vtsls ends', async () => {
    client = new LanguageClient(root, paths)
    await client.start()
    client.open(app(), 'vue', appVue)
    await vi.waitFor(() => expect(client.alive('vue')).toHaveLength(1), { timeout: 60_000 })
    await poll(() => client.problems(app()), [])
    const [firstVue = 0] = client.alive('vue')
    const [firstTypescript = 0] = client.alive('typescript')

    process.kill(firstVue, 'SIGKILL')

    await vi.waitFor(() => expect(client.statuses.map(({ state, generation }) => `${state} ${generation}`)).toEqual(['restarting 1', 'running 2']), { timeout: 30_000 })
    // vtsls goes with the Vue server, whose state is tied to the tsserver of that vtsls.
    await vi.waitFor(() => expect(client.alive('typescript')).toHaveLength(1), { timeout: 30_000 })
    expect(client.alive('typescript')).not.toContain(firstTypescript)
    expect(client.alive('vue')).toHaveLength(0)

    // A new process knows nothing of the old client: the UI starts over, and the Vue server with it.
    await client.initialize()
    client.open(app(), 'vue', appVue.replace('function describe', "const wrong: number = 'text'\nvoid wrong\n\nfunction describe"))
    await vi.waitFor(() => expect(client.problems(app())).toEqual([scriptError]), { timeout: 60_000 })
    expect(client.alive('vue')).toHaveLength(1)

    const [secondVue = 0] = client.alive('vue')
    const [secondTypescript = 0] = client.alive('typescript')
    process.kill(secondTypescript, 'SIGKILL')

    await vi.waitFor(() => expect(client.statuses.at(-1)).toMatchObject({ state: 'running', generation: 3 }), { timeout: 30_000 })
    await vi.waitFor(() => expect(client.alive('vue')).not.toContain(secondVue), { timeout: 30_000 })
    expect(client.alive('typescript')).toHaveLength(1)
    expect(client.alive('typescript')).not.toContain(secondTypescript)
  }, 180_000)
})

/** Documents are only read in these checks, so one pair of servers answers all of them. */
describe('requests in a .vue file', () => {
  beforeAll(async () => {
    createProject()
    client = new LanguageClient(root, paths)
    await client.start()
    client.open(app(), 'vue', appVue)
    await poll(() => client.problems(app()), [])
  }, 120_000)
  afterAll(removeProject)
  // Whatever a check typed, the next one starts from the file as it is.
  afterEach(() => client.change(app(), appVue))

  const completionLabels = async (path: string, position: Position, character?: string): Promise<string[]> => {
    const answer = await client.ask<{ items: { label: string }[] } | null>('textDocument/completion', {
      textDocument: { uri: uriOf(path) },
      position,
      context: character ? { triggerKind: 2, triggerCharacter: character } : { triggerKind: 1 },
    })
    return (answer?.items ?? []).map(({ label }) => label)
  }

  describe('completion', () => {
    it('offers the members of a value in the script block', async () => {
      const text = appVue.replace('  return formatCount(counter.value.total)', '  counter.value.\n  return 1')
      client.change(app(), text)
      const labels = await completionLabels(app(), client.at(app(), 'counter.value.', 'counter.value.'.length))

      expect(labels.toSorted()).toEqual(['label', 'total'])
    })

    it('offers the members of a value in a template expression', async () => {
      client.change(app(), appVue.replace('</footer>', '{{ counter. }}</footer>'))
      const labels = await completionLabels(app(), client.at(app(), 'counter. }}', 'counter.'.length), '.')

      expect(labels.toSorted()).toEqual(['label', 'total'])
    })

    it('offers a component by name, and its props after a colon', async () => {
      client.change(app(), appVue.replace('  <footer>', '  <Coun\n  <footer>'))
      const tags = await completionLabels(app(), client.at(app(), '<Coun', '<Coun'.length))
      expect(tags).toContain('CounterDisplay')

      client.change(app(), appVue.replace('  <footer>', '  <CounterDisplay : />\n  <footer>'))
      const position = client.at(app(), '<CounterDisplay : />', '<CounterDisplay :'.length)
      const props = await completionLabels(app(), position, ':')
      expect(props).toEqual(expect.arrayContaining([':headline', ':amount']))
    })

    it('has no items for a character that only .vue files want, in a .ts file', async () => {
      client.open(counter(), 'typescript', useCounterTs)
      try {
        const answer = await client.ask('textDocument/completion', {
          textDocument: { uri: uriOf(counter()) },
          position: client.at(counter(), 'label: string', 'label:'.length),
          context: { triggerKind: 2, triggerCharacter: ':' },
        })

        expect(answer).toBeNull()
      } finally {
        client.close(counter())
      }
    })

    it('says that completions can be resolved, and that ":" opens them', async () => {
      const capabilities = (client.received.find((each) => each.result !== undefined)?.result as {
        capabilities: { completionProvider: { resolveProvider: boolean; triggerCharacters: string[] } }
      }).capabilities

      expect(capabilities.completionProvider.resolveProvider).toBe(true)
      expect(capabilities.completionProvider.triggerCharacters).toEqual(expect.arrayContaining(['.', '<', ':']))
    })
  })

  interface Link {
    targetUri: string
    targetSelectionRange: Range
  }

  const jumps = [
    {
      title: 'from a template expression into a closed .ts file',
      needle: '{{ formatCount',
      offset: 5,
      file: counter,
      line: 17,
      character: 16,
      text: 'export function formatCount(count: number): string {',
    },
    {
      title: 'from the script block into a closed .ts file',
      needle: 'useCounter(0)',
      offset: 3,
      file: counter,
      line: 7,
      character: 16,
      text: 'export function useCounter(start: number) {',
    },
    {
      title: 'from a component tag to the component file',
      needle: '<CounterDisplay',
      offset: 4,
      file: display,
      line: 0,
      character: 0,
      text: '<script setup lang="ts">',
    },
    {
      title: 'from a prop attribute to its declaration in the other component',
      needle: ':headline',
      offset: 3,
      file: display,
      line: 2,
      character: 2,
      text: '  headline: string',
    },
    {
      title: 'from a template event handler to the script block of the same file',
      needle: 'increment(1)',
      offset: 3,
      file: app,
      line: 4,
      character: 17,
      text: 'const { counter, increment } = useCounter(0)',
    },
  ]

  describe('definition', () => {
    const texts = (): Record<string, string> => ({
      [app()]: appVue,
      [display()]: counterDisplayVue,
      [counter()]: useCounterTs,
    })

    for (const jump of jumps) {
      it(`goes ${jump.title}`, async () => {
        const links = await client.ask<Link[]>('textDocument/definition', {
          textDocument: { uri: uriOf(app()) },
          position: client.at(app(), jump.needle, jump.offset),
        })

        // The first target is the one the editor goes to. It is the name, not the declaration.
        const [first] = links
        expect(canonicalUri(first?.targetUri ?? '')).toBe(canonicalUri(uriOf(jump.file())))
        expect(first?.targetSelectionRange.start).toEqual({ line: jump.line, character: jump.character })
        const text = texts()[jump.file()] ?? ''
        expect(text.split('\n')[first?.targetSelectionRange.start.line ?? 0]).toBe(jump.text)
        // Vtsls and the Vue server may both know the place: it comes once.
        expect(new Set(links.map(({ targetUri, targetSelectionRange }) => JSON.stringify([targetUri, targetSelectionRange]))).size).toBe(links.length)
      })
    }
  })

  describe('rename', () => {
    const rename = async (path: string, position: Position, newName: string): Promise<Record<string, string>> => {
      const edit = await client.ask<{ changes: Record<string, TextEdit[]> }>('textDocument/rename', {
        textDocument: { uri: uriOf(path) },
        position,
        newName,
      })
      const sources: Record<string, string> = {
        [uriOf(app())]: appVue,
        [uriOf(display())]: counterDisplayVue,
        [uriOf(counter())]: useCounterTs,
      }
      // A request about a .ts file is vtsls's alone and goes through as it is. It escapes more
      // characters than Node does (on Windows it also writes the drive as "c%3A" or "c:"), and the
      // editor decodes the URI, so the test compares paths.
      const spelled = new Map(Object.keys(sources).map((uri) => [canonicalUri(uri), uri]))
      return Object.fromEntries(
        Object.entries(edit.changes).map(([uri, edits]) => {
          const same = spelled.get(canonicalUri(uri)) ?? uriOf(fileURLToPath(canonicalUri(uri)))
          return [same, applyEdits(sources[same] ?? '', edits)]
        }),
      )
    }

    const replaced = (text: string, changes: [string, string][]): string =>
      changes.reduce((result, [from, to]) => {
        if (!result.includes(from)) throw new Error(`Fixture text not found: ${from}`)
        return result.replace(from, to)
      }, text)

    it('from a template: changes the template and a closed .ts file', async () => {
      const result = await rename(app(), client.at(app(), 'counter.label', 'counter.'.length + 1), 'caption')

      expect(result).toEqual({
        [uriOf(app())]: replaced(appVue, [['counter.label', 'counter.caption']]),
        [uriOf(counter())]: replaced(useCounterTs, [
          ['  label: string', '  caption: string'],
          ["label: 'Klicks'", "caption: 'Klicks'"],
        ]),
      })
    })

    it('from a .ts file: changes import, script and template of a closed .vue file', async () => {
      client.open(counter(), 'typescript', useCounterTs)
      const position = client.at(counter(), 'function formatCount', 'function '.length + 2)

      let result: Record<string, string>
      try {
        result = await rename(counter(), position, 'formatTotal')
      } finally {
        client.close(counter())
      }

      expect(result).toEqual({
        [uriOf(counter())]: replaced(useCounterTs, [['function formatCount', 'function formatTotal']]),
        [uriOf(app())]: replaced(appVue, [
          ['{ formatCount, useCounter }', '{ formatTotal, useCounter }'],
          ['return formatCount(', 'return formatTotal('],
          ['{{ formatCount(', '{{ formatTotal('],
        ]),
      })
    })

    it('from a usage of an import: renames the declaration instead of adding an alias', async () => {
      const result = await rename(app(), client.at(app(), '{{ formatCount', 5), 'formatTotal')

      expect(result).toEqual({
        [uriOf(app())]: replaced(appVue, [
          ['{ formatCount, useCounter }', '{ formatTotal, useCounter }'],
          ['return formatCount(', 'return formatTotal('],
          ['{{ formatCount(', '{{ formatTotal('],
        ]),
        [uriOf(counter())]: replaced(useCounterTs, [['function formatCount', 'function formatTotal']]),
      })
    })

    it('of a prop attribute: changes the closed child component', async () => {
      const result = await rename(app(), client.at(app(), ':headline', 3), 'heading')

      expect(result).toEqual({
        [uriOf(app())]: replaced(appVue, [[':headline=', ':heading=']]),
        [uriOf(display())]: replaced(counterDisplayVue, [
          ['  headline: string', '  heading: string'],
          ['{{ headline }}', '{{ heading }}'],
        ]),
      })
    })

    it('refuses a rename that would change a library file', async () => {
      // The first character after "{{ " is also a helper of the Vue compiler in node_modules.
      await expect(rename(app(), client.at(app(), '{{ formatCount', 3), 'formatTotal')).rejects.toThrow(
        'node_modules',
      )
    })
  })

  describe('hover and usages', () => {
    it('tells the type of a value in a template, once for what both servers know', async () => {
      const hover = await client.ask<{ contents: { value: string } | string } | null>('textDocument/hover', {
        textDocument: { uri: uriOf(app()) },
        position: client.at(app(), '{{ formatCount', 5),
      })

      const text = typeof hover?.contents === 'string' ? hover.contents : (hover?.contents.value ?? '')
      expect(text).toContain('formatCount(count: number): string')
    })

    it('lists every usage of a name in .vue and .ts files, each once', async () => {
      const usages = await client.ask<{ uri: string; range: Range }[]>('textDocument/references', {
        textDocument: { uri: uriOf(app()) },
        position: client.at(app(), '{{ formatCount', 5),
        context: { includeDeclaration: true },
      })

      const places = usages.map(({ uri, range }) => `${uri.slice(uri.lastIndexOf('/') + 1)}:${range.start.line}`)
      expect(places.toSorted()).toEqual(['App.vue:14', 'App.vue:2', 'App.vue:7', 'useCounter.ts:17'])
    })
  })
})
