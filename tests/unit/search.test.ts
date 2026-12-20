import type { IpcMainInvokeEvent } from 'electron'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeText } from '../../src/main/editor/codec'
import { createIpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import { hitsOfLine } from '../../src/main/search/hits'
import { registerSearchHandlers } from '../../src/main/search/service'
import { isCloseOf } from '../../src/renderer/src/modal'
import { documentOf } from '../../src/renderer/src/editor/document'
import { prepare, rankFiles } from '../../src/renderer/src/search/fuzzy'
import type { Project } from '../../src/shared/projects'
import { onWindows } from './mac-only'
import {
  searchChannels,
  type ContentResult,
  type FileListResult,
  type SearchHit,
  type SearchKind,
  type SearchLimits,
} from '../../src/shared/search'

interface Sandbox {
  base: string
  registry: ProjectRegistry
  project: Project
  put(name: string, content?: string | Buffer): string
}

let box: Sandbox
const disposers: (() => void)[] = []

beforeEach(async () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-search-')))
  const root = join(base, 'project')
  mkdirSync(root)
  const registry = createProjectRegistry()
  const project = await registry.open(root)
  box = {
    base,
    registry,
    project,
    put(name, content = 'needle\n') {
      const path = join(root, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
      return path
    },
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  vi.restoreAllMocks()
  rmSync(box.base, { recursive: true, force: true })
})

/** The search domain with its IPC, as the UI calls it. */
function searching(
  env: Record<string, string> = { PATH: process.env.PATH ?? '' },
  limits: Partial<SearchLimits> = {},
) {
  type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  const handlers = new Map<string, Handler>()
  const ipc = createIpcRegistrar(
    {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
      on: () => {
        throw new Error('the search has no one-way messages')
      },
    },
    () => true,
  )
  const dispose = registerSearchHandlers(
    { ipc, projects: box.registry },
    { environment: async () => env, limits },
  )
  disposers.push(dispose)
  const call = async <Result>(channel: string, ...args: unknown[]): Promise<Result> => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`No handler for ${channel}`)
    return (await handler({} as IpcMainInvokeEvent, ...args)) as Result
  }
  const id = box.project.id
  return {
    call,
    dispose,
    list: (projectId = id) => call<FileListResult>(searchChannels.listFiles, projectId),
    search: (query: string, projectId = id) =>
      call<ContentResult>(searchChannels.searchContent, projectId, query),
    cancel: (kind: SearchKind) => call(searchChannels.cancel, id, kind),
  }
}

function done<Result extends FileListResult | ContentResult>(
  result: Result,
): Extract<Result, { status: 'done' }> {
  expect(result.status).toBe('done')
  return result as Extract<Result, { status: 'done' }>
}

/** `path:line:column` of every hit. */
const places = (result: ContentResult): string[] =>
  done(result).files.flatMap((file) =>
    file.hits.map((hit) => `${file.path}:${hit.line}:${hit.column}`),
  )

/** A project with everything that a search must find or leave alone. */
function mixedProject(): void {
  box.put('src/app/main.ts')
  box.put('README.md')
  box.put('.env')
  box.put('.github/workflows/ci.yml')
  box.put('with space/Übersicht -x.txt')
  box.put('.gitignore', 'ignored.txt\ndist/\n')
  box.put('ignored.txt')
  box.put('dist/bundle.js')
  box.put('.git/config')
  box.put('node_modules/pkg/index.js')
  box.put('web/node_modules/pkg/index.js')
  box.put('.DS_Store')
  box.put('.endurance-save-0123', 'needle\n')
  box.put('image.bin', Buffer.from('needle\0needle\n'))
  const outside = join(box.base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.txt'), 'needle\n')
  symlinkSync(outside, join(box.project.root, 'linked-folder'))
  symlinkSync(join(outside, 'secret.txt'), join(box.project.root, 'linked-file'))
}

const textFiles = [
  '.env',
  '.github/workflows/ci.yml',
  'README.md',
  'src/app/main.ts',
  'with space/Übersicht -x.txt',
]

describe('the list of files for quick open', () => {
  it('has hidden files, and neither ignored ones nor .git, node_modules or links', async () => {
    mixedProject()

    const result = done(await searching().list())

    expect(result.files).toEqual(
      [...textFiles, '.gitignore', 'image.bin'].sort(),
    )
    expect(result).toMatchObject({ truncated: null, incomplete: false })
  })

  it('is empty for an empty folder', async () => {
    expect(await searching().list()).toEqual({
      status: 'done',
      files: [],
      truncated: null,
      incomplete: false,
    })
  })

  it('is cut off at its limit, and says so', async () => {
    for (let index = 0; index < 8; index++) box.put(`f${index}`)

    const result = done(await searching(undefined, { files: 5 }).list())

    expect(result.files).toHaveLength(5)
    expect(result.truncated).toBe('files')
    expect(done(await searching(undefined, { files: 8 }).list()).truncated).toBeNull()
  })

  it.skipIf(onWindows)('says that not everything could be read (not on Windows: chmod 0 does not lock a folder)', async () => {
    box.put('a')
    box.put('locked/b')
    const locked = join(box.project.root, 'locked')
    chmodSync(locked, 0)
    try {
      const result = done(await searching().list())
      expect(result).toMatchObject({ files: ['a'], incomplete: true })
      expect(done(await searching().search('needle'))).toMatchObject({ incomplete: true })
    } finally {
      chmodSync(locked, 0o755)
    }
  })
})

describe('the content search', () => {
  it('looks into the same files, leaving out binary ones', async () => {
    mixedProject()

    const result = done(await searching().search('needle'))

    expect(result.files.map((file) => file.path).sort()).toEqual([...textFiles].sort())
    expect(result).toMatchObject({ truncated: null, longLines: [], incomplete: false })
  })

  it('does not follow links, whatever the configuration of ripgrep says', async () => {
    mixedProject()
    const config = join(box.base, 'ripgreprc')
    writeFileSync(config, '--follow\n--no-ignore\n')
    const search = searching({ PATH: process.env.PATH ?? '', RIPGREP_CONFIG_PATH: config })

    const found = done(await search.search('needle')).files.map((file) => file.path)
    const listed = done(await search.list()).files

    expect(found.filter((path) => /linked|ignored/.test(path))).toEqual([])
    expect(listed.filter((path) => /linked|ignored/.test(path))).toEqual([])
  })

  it.each([
    ['LF', 'first\ngrün 👋 needle\n', 2, 9],
    ['CRLF', 'first\r\ngrün 👋 needle\r\n', 2, 9],
    ['a byte order mark, in the first line', '﻿grün 👋 needle\r\n', 1, 9],
    ['CR only', 'first\rsecond\rgrün 👋 needle\r', 3, 9],
    ['mixed line breaks', 'a\r\nb\rc\ngrün 👋 needle\r\n', 3, 9],
    ['no line break at the end', 'grün 👋 needle', 1, 9],
  ])('counts line and column as the editor does, with %s', async (_label, content, line, column) => {
    box.put('a.txt', content)

    const result = done(await searching().search('needle'))
    const hit = result.files[0]?.hits[0] as SearchHit

    expect(hit).toMatchObject({ line, column, length: 6 })
    // Against the document that the editor builds from the same bytes.
    const decoded = decodeText(Buffer.from(content))
    if (typeof decoded === 'string') throw new Error(decoded)
    const text = documentOf(decoded).line(hit.line).text
    expect(text.slice(hit.column - 1, hit.column - 1 + hit.length)).toBe('needle')
    expect(hit.preview.slice(hit.start, hit.end)).toBe('needle')
    expect(hit.preview).not.toContain('\r')
  })

  it('has one hit for each line of a file with CR only', async () => {
    box.put('a.txt', 'needle\rnothing\rx needle needle\r')

    expect(places(await searching().search('needle'))).toEqual(['a.txt:1:1', 'a.txt:3:3'])
  })

  it('measures a match beyond ASCII in the positions of the editor', async () => {
    box.put('a.txt', 'ä👋Ö end\n')

    const result = done(await searching().search('👋Ö'))

    expect(result.files[0]?.hits[0]).toMatchObject({ column: 2, length: 3, start: 1, end: 4 })
  })

  it('takes the text as it is, also what looks like an option or a pattern', async () => {
    box.put('a.txt', 'x --files y\nf(a.b)\naxb\n-e\n$HOME `id` "\n')
    const search = searching()

    expect(places(await search.search('--files'))).toEqual(['a.txt:1:3'])
    expect(places(await search.search('(a.b)'))).toEqual(['a.txt:2:2'])
    expect(places(await search.search('a.b'))).toEqual(['a.txt:2:3'])
    expect(places(await search.search('-e'))).toEqual(['a.txt:4:1'])
    expect(places(await search.search('$HOME `id` "'))).toEqual(['a.txt:5:1'])
  })

  it('looks at upper case only if the text has some', async () => {
    box.put('a.txt', 'Needle\nneedle\n')
    const search = searching()

    expect(places(await search.search('needle'))).toEqual(['a.txt:1:1', 'a.txt:2:1'])
    expect(places(await search.search('Needle'))).toEqual(['a.txt:1:1'])
  })

  it('finds nothing without an error', async () => {
    box.put('a.txt')

    expect(await searching().search('haystack')).toEqual({
      status: 'done',
      files: [],
      truncated: null,
      longLines: [],
      incomplete: false,
    })
  })

  it('sorts the files by path', async () => {
    for (const name of ['b10', 'b9', 'a/z', 'c']) box.put(name)

    const result = done(await searching().search('needle'))

    expect(result.files.map((file) => file.path)).toEqual(['a/z', 'b9', 'b10', 'c'])
  })

  it('shows a limited number of lines per file, and says so', async () => {
    box.put('many.txt', 'needle\n'.repeat(10))
    box.put('exact.txt', 'needle\n'.repeat(3))

    const result = done(await searching(undefined, { hitsPerFile: 3 }).search('needle'))

    expect(result.files.map((file) => [file.path, file.hits.length, file.truncated])).toEqual([
      ['exact.txt', 3, false],
      ['many.txt', 3, true],
    ])
    expect(result.truncated).toBeNull()
  })

  it('stops at the limit for all hits, and says so', async () => {
    for (let index = 0; index < 6; index++) box.put(`f${index}`, 'needle\nneedle\n')

    const result = done(await searching(undefined, { hits: 5 }).search('needle'))

    expect(result.files.reduce((sum, file) => sum + file.hits.length, 0)).toBe(5)
    expect(result.truncated).toBe('hits')
    expect(done(await searching(undefined, { hits: 12 }).search('needle')).truncated).toBeNull()
  })

  it('leaves out lines that are too long, and names their files', async () => {
    box.put('min.js', `${'needle;'.repeat(2000)}\nshort needle\n`)
    box.put('a.txt')

    const result = await searching(undefined, { lineBytes: 4000 }).search('needle')

    expect(done(result).longLines).toEqual(['min.js'])
    expect(places(result)).toEqual(['a.txt:1:1', 'min.js:2:7'])
  })

  it('rejects what is not a search, and projects that are not open', async () => {
    const { call, search, list } = searching()
    const id = box.project.id

    for (const args of [[id], [id, ''], [id, 'a\nb'], [id, 'a\0'], [id, 'x'.repeat(1001)], [id, 1]]) {
      await expect(call(searchChannels.searchContent, ...args)).rejects.toThrow('Blocked')
    }
    await expect(call(searchChannels.cancel, id, 'all')).rejects.toThrow('Blocked')
    await expect(call(searchChannels.listFiles, 1)).rejects.toThrow('Blocked')
    await expect(search('x', 'unknown')).rejects.toThrow('not open')
    await expect(list('unknown')).rejects.toThrow('not open')
  })

  it('says that ripgrep is missing', async () => {
    box.put('a')
    const search = searching({ PATH: join(box.base, 'no-such-folder') })

    expect(await search.search('needle')).toEqual({ status: 'failed', reason: 'rg-missing' })
    expect(await search.list()).toEqual({ status: 'failed', reason: 'rg-missing' })
  })
})

describe.skipIf(onWindows)('running ripgrep (not on Windows: a fake rg that is a shell script, and signals to its process)', () => {
  let log: string

  /** An `rg` that notes its process and arguments, prints `output` and then never ends. */
  function endlessRg(output = ''): Record<string, string> {
    const bin = join(box.base, 'bin')
    mkdirSync(bin, { recursive: true })
    log = join(box.base, 'rg.log')
    writeFileSync(join(box.base, 'output'), output)
    writeFileSync(
      join(bin, 'rg'),
      `#!/bin/sh
echo "$$ $*" >> '${log}'
pwd > '${log}.cwd'
/bin/cat '${join(box.base, 'output')}'
exec /bin/sleep 30
`,
      { mode: 0o755 },
    )
    return { PATH: bin }
  }

  const started = (): { pid: number; args: string }[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => ({
            pid: Number(line.slice(0, line.indexOf(' '))),
            args: line.slice(line.indexOf(' ') + 1),
          }))
      : []
  const running = async (count: number): Promise<number[]> => {
    await vi.waitFor(() => expect(started()).toHaveLength(count))
    return started().map(({ pid }) => pid)
  }
  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const hasEnded = (pid: number): Promise<void> =>
    vi.waitFor(() => expect(isAlive(pid), `rg ${pid} is gone`).toBe(false))
  const soon = <T>(result: Promise<T>): Promise<T | 'no answer'> =>
    Promise.race([
      result,
      new Promise<'no answer'>((resolve) => setTimeout(() => resolve('no answer'), 3000)),
    ])
  const cancelled = { status: 'cancelled' }

  it('passes the text behind "--", as one argument', async () => {
    const search = searching(endlessRg())
    void search.search('--pre=evil; x')
    await running(1)

    expect(started()[0]?.args).toMatch(/ -- --pre=evil; x /)
    expect(started()[0]?.args.endsWith(` ${box.project.root}`)).toBe(true)
    expect(started()[0]?.args).toContain('--no-config')
    expect(started()[0]?.args).toContain('--no-follow')
  })

  // IDE-134: the project is an argument, not the folder ripgrep runs in.
  it('runs in the root folder, and gets the project as its path', async () => {
    const search = searching(endlessRg())
    void search.search('a')
    void search.list()
    await running(2)

    await vi.waitFor(() => expect(existsSync(`${log}.cwd`)).toBe(true))
    expect(readFileSync(`${log}.cwd`, 'utf8').trim()).toBe('/')
    expect(started().map(({ args }) => args.endsWith(` ${box.project.root}`))).toEqual([true, true])
  })

  it('does not start a ripgrep of the project that a relative PATH entry leads to', async () => {
    const marker = join(box.base, 'project-rg-ran')
    box.put('tools/rg', `#!/bin/sh\necho ran > '${marker}'\n`)
    chmodSync(join(box.project.root, 'tools', 'rg'), 0o755)
    const search = searching({ PATH: `tools:.:${join(box.base, 'no-such-folder')}` })

    expect(await search.search('needle')).toEqual({ status: 'failed', reason: 'rg-missing' })
    expect(await search.list()).toEqual({ status: 'failed', reason: 'rg-missing' })
    expect(existsSync(marker)).toBe(false)
  })

  it('kills a search that a newer one of the same kind replaces', async () => {
    const search = searching(endlessRg())
    const first = search.search('a')
    const [pid = 0] = await running(1)

    void search.search('ab')

    expect(await soon(first)).toEqual(cancelled)
    await hasEnded(pid)
    const [, second = 0] = await running(2)
    expect(isAlive(second)).toBe(true)
  })

  it('also replaces a search that has not started yet', async () => {
    const search = searching(endlessRg())

    const first = search.search('a')
    void search.search('ab')

    expect(await soon(first)).toEqual(cancelled)
    await running(1)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(started().map(({ args }) => args.endsWith(` -- ab ${box.project.root}`))).toEqual([true])
  })

  it('lets the two kinds of search and two projects run side by side', async () => {
    mkdirSync(join(box.base, 'other'))
    const other = await box.registry.open(join(box.base, 'other'))
    const search = searching(endlessRg())

    void search.search('a')
    void search.list()
    void search.search('a', other.id)

    const pids = await running(3)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(pids.map(isAlive)).toEqual([true, true, true])
  })

  it('kills on request only the kind that was asked for', async () => {
    const search = searching(endlessRg())
    const content = search.search('a')
    const [contentPid = 0] = await running(1)
    const files = search.list()
    const [, filesPid = 0] = await running(2)

    await search.cancel('files')

    expect(await soon(files)).toEqual(cancelled)
    await hasEnded(filesPid)
    expect(isAlive(contentPid)).toBe(true)
    await search.cancel('content')
    expect(await soon(content)).toEqual(cancelled)
  })

  it('kills the searches of a project that closes', async () => {
    const search = searching(endlessRg())
    const content = search.search('a')
    const files = search.list()
    const pids = await running(2)

    box.registry.close(box.project.id)

    expect(await soon(content)).toEqual(cancelled)
    expect(await soon(files)).toEqual(cancelled)
    await Promise.all(pids.map(hasEnded))
  })

  it('kills everything when the app quits, at once, and starts nothing after that', async () => {
    const search = searching(endlessRg())
    const content = search.search('a')
    const [pid = 0] = await running(1)

    search.dispose()

    expect(await soon(content)).toEqual(cancelled)
    await hasEnded(pid)
    expect(await soon(search.list())).toEqual(cancelled)
    expect(started()).toHaveLength(1)
  })

  it('stops after its time limit with what it has, and says so', async () => {
    const match = JSON.stringify({
      type: 'match',
      data: {
        path: { text: './a.txt' },
        lines: { text: 'needle\n' },
        line_number: 1,
        submatches: [{ start: 0, end: 6 }],
      },
    })
    const search = searching(endlessRg(`${match}\n`), { timeoutMs: 500 })

    const result = await soon(search.search('needle'))

    expect(result).toMatchObject({ status: 'done', truncated: 'time' })
    expect(places(result as ContentResult)).toEqual(['a.txt:1:1'])
    await hasEnded(started()[0]?.pid ?? 0)
  })

  /** An `rg` that prints these lines, one per record, and ends. */
  function printingRg(lines: string[]): Record<string, string> {
    const bin = join(box.base, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(box.base, 'lines'), lines.join('\n') + '\n')
    writeFileSync(join(bin, 'rg'), `#!/bin/sh\n/bin/cat '${join(box.base, 'lines')}'\n`, { mode: 0o755 })
    return { PATH: bin }
  }
  const matchIn = (path: object): string =>
    JSON.stringify({
      type: 'match',
      data: {
        path,
        lines: { text: 'needle\n' },
        line_number: 1,
        submatches: [{ match: { text: 'needle' }, start: 0, end: 6 }],
      },
    })

  // IDE-149: a file name that is not UTF-8 comes as `path.bytes`.
  it('keeps a hit in a file whose name is not UTF-8, with the characters that can be shown', async () => {
    const bytes = Buffer.concat([Buffer.from(`${box.project.root}/caf`), Buffer.from([0xe9]), Buffer.from('.txt')])
    const search = searching(printingRg([matchIn({ bytes: bytes.toString('base64') })]))

    const result = done(await search.search('needle'))

    expect(result.files.map((file) => file.path)).toEqual(['caf\ufffd.txt'])
  })

  // IDE-149: one broken line of ripgrep must not take the main process down.
  it('skips a line of ripgrep that is no JSON, and goes on with the rest', async () => {
    const search = searching(printingRg(['{"type":"mat', matchIn({ text: `${box.project.root}/a.txt` })]))

    const result = done(await search.search('needle'))

    expect(result.files.map((file) => file.path)).toEqual(['a.txt'])
  })

  it('reports a ripgrep that fails altogether', async () => {
    const bin = join(box.base, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'rg'), '#!/bin/sh\necho broken >&2\nexit 2\n', { mode: 0o755 })
    const search = searching({ PATH: bin })

    expect(await search.search('a')).toEqual({ status: 'failed', reason: 'failed' })
    expect(await search.list()).toEqual({ status: 'failed', reason: 'failed' })
  })
})

describe('the preview of a line', () => {
  const preview = (line: string, match: string): SearchHit => {
    const bytes = Buffer.from(`${line}\n`)
    const start = bytes.indexOf(match)
    const hit = hitsOfLine(bytes, 1, [{ start, end: start + Buffer.byteLength(match) }])[0]
    if (!hit) throw new Error('no hit')
    return hit
  }

  it('drops the indentation', () => {
    expect(preview('\t    const needle = 1', 'needle')).toMatchObject({
      preview: 'const needle = 1',
      start: 6,
      end: 12,
      column: 12,
    })
  })

  it('cuts a long line around the match, and marks what is cut off', () => {
    const hit = preview(`${'a'.repeat(500)}needle${'b'.repeat(500)}`, 'needle')

    expect(hit.preview.startsWith('…a')).toBe(true)
    expect(hit.preview.endsWith('b…')).toBe(true)
    expect(hit.preview.length).toBeLessThanOrEqual(202)
    expect(hit.preview.slice(hit.start, hit.end)).toBe('needle')
    expect(hit.column).toBe(501)
  })

  it('never cuts a character in half', () => {
    for (let shift = 0; shift < 2; shift++) {
      const before = `x${'👋'.repeat(100)}${'y'.repeat(shift)}`
      const hit = preview(`${before}needle${'👋'.repeat(200)}`, 'needle')
      // With the "u" flag, only half a character matches this.
      expect(hit.preview, `shifted by ${shift}`).not.toMatch(/\p{Surrogate}/u)
      expect(hit.preview.slice(hit.start, hit.end)).toBe('needle')
    }
  })

  it('keeps a very long match inside the preview', () => {
    const hit = preview(`start ${'n'.repeat(500)}`, 'n'.repeat(500))

    expect(hit.length).toBe(500)
    expect(hit.end).toBeLessThanOrEqual(hit.preview.length)
    expect(hit.end).toBeGreaterThan(hit.start)
  })
})

describe('matching file names', () => {
  const rank = (query: string, paths: string[], limit = 50) =>
    rankFiles(prepare(paths), query, limit).paths

  it('finds the letters of the query in their order, in any case', () => {
    const paths = ['app/useForecast.ts', 'app/useUnits.ts', 'README.md']

    expect(rank('ufc', paths)).toEqual(['app/useForecast.ts'])
    expect(rank('readme', paths)).toEqual(['README.md'])
    expect(rank('cfu', paths)).toEqual([])
  })

  it('puts a match in the name before one in the folders', () => {
    expect(rank('main', ['main/other.ts', 'src/x/main.ts'])).toEqual([
      'src/x/main.ts',
      'main/other.ts',
    ])
  })

  it('puts the whole name first, then its start, then the start of a word', () => {
    const paths = ['remain.ts', 'app-main.ts', 'mainframe.ts', 'deep/down/main.ts']

    expect(rank('main', paths)).toEqual([
      'deep/down/main.ts',
      'mainframe.ts',
      'app-main.ts',
      'remain.ts',
    ])
  })

  it('prefers the starts of words, written together or apart', () => {
    expect(rank('fc', ['traffic.ts', 'ForecastChart.vue'])[0]).toBe('ForecastChart.vue')
    expect(rank('sm', ['assume.ts', 'shell_map.ts'])[0]).toBe('shell_map.ts')
  })

  it('takes several words in any order, and parts of the path', () => {
    const paths = ['server/api/stations.ts', 'app/stations/list.vue']

    expect(rank('stations server', paths)).toEqual(['server/api/stations.ts'])
    expect(rank('stations/li', paths)).toEqual(['app/stations/list.vue'])
  })

  it('finds names however their characters are composed', () => {
    const decomposed = 'Übersicht.md'.normalize('NFD')

    expect(rank('über'.normalize('NFC'), [decomposed])).toEqual([decomposed])
    expect(rank('über'.normalize('NFD'), ['Übersicht.md'.normalize('NFC')])).toHaveLength(1)
  })

  it('keeps the order of the list without a query, and counts what it leaves out', () => {
    const paths = ['a', 'b', 'c']

    expect(rankFiles(prepare(paths), '  ', 2)).toEqual({ paths: ['a', 'b'], total: 3 })
    expect(rankFiles(prepare(['ab', 'ac', 'x']), 'a', 1)).toEqual({ paths: ['ab'], total: 2 })
  })

  it('picks the best ones without sorting everything that matches (IDE-184)', () => {
    const paths = Array.from({ length: 5000 }, (_, index) => `src/part-${index}/file${index}.ts`)
    const candidates = prepare(paths)
    const sort = vi.spyOn(Array.prototype, 'sort')

    const ranked = rankFiles(candidates, 'file', 50)

    expect(sort).not.toHaveBeenCalled()
    sort.mockRestore()
    expect(ranked.total).toBe(5000)
    expect(ranked.paths).toHaveLength(50)
  })

  it('ranks like a full sort would: by score, and the earlier file first among equals', () => {
    // Many files that score the same, and a few that score better.
    const paths = [
      ...Array.from({ length: 300 }, (_, index) => `dir/x${index}/same.ts`),
      'dir/other/a.ts',
      'same.ts',
      'dir/same.ts',
    ]
    const candidates = prepare(paths)

    const top = rankFiles(candidates, 'same', 5).paths

    expect(top[0]).toBe('same.ts')
    expect(top.slice(1)).toEqual(['dir/same.ts', 'dir/x0/same.ts', 'dir/x1/same.ts', 'dir/x2/same.ts'])
  })

  it('stays quick with a very large project', () => {
    const paths = Array.from(
      { length: 100_000 },
      (_, index) => `packages/module-${index % 97}/src/components/SomeComponent${index}.vue`,
    )
    const candidates = prepare(paths)

    const before = performance.now()
    for (const query of ['s', 'comp', 'mod src some', 'smcmp99999']) {
      rankFiles(candidates, query, 50)
    }
    const each = (performance.now() - before) / 4

    expect(rankFiles(candidates, 'component99999', 50).paths[0]).toContain('99999')
    expect(each, `${Math.round(each)} ms per query`).toBeLessThan(400)
  })
})

// Chromium reports a closed dialog a moment later. By then quick open may be open again.
describe('the close event of a dialog', () => {
  const dialog = (open: boolean): EventTarget & { open: boolean } =>
    Object.assign(new EventTarget(), { open })

  it('counts when that dialog was closed from outside of the app', () => {
    const shown = dialog(false)

    expect(isCloseOf(shown, shown)).toBe(true)
  })

  it('does not count while the same dialog is open again', () => {
    const reopened = dialog(true)

    expect(isCloseOf(reopened, reopened)).toBe(false)
  })

  it('does not count for a dialog that another one has replaced', () => {
    const old = dialog(false)

    expect(isCloseOf(old, dialog(true))).toBe(false)
    expect(isCloseOf(old, dialog(false)), 'the new one is not shown yet').toBe(false)
    expect(isCloseOf(old, null), 'quick open is gone').toBe(false)
  })
})
