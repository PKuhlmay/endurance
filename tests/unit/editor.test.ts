import { redo, undo } from '@codemirror/commands'
import { language, syntaxTree } from '@codemirror/language'
import { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { MenuItemConstructorOptions, WebContents } from 'electron'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeText, encodeText } from '../../src/main/editor/codec'
import { readProjectFile, writeProjectFile } from '../../src/main/editor/disk'
import { maxWatchedFiles, registerEditorIpc } from '../../src/main/editor'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import { renameEntry } from '../../src/main/files/operations'
import { approveDiscarding, askBeforeDiscarding } from '../../src/main/editor/unload'
import { createFileWatcher } from '../../src/main/editor/watcher'
import type { MainContext } from '../../src/main/domain'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import {
  createEditorState,
  documentOf,
  maxReloadSteps,
  replaceDocument,
} from '../../src/renderer/src/editor/document'
import { detectIndent, languageOf } from '../../src/renderer/src/editor/languages'
import { useClosingStore } from '../../src/renderer/src/stores/closing'
import { isUnsaved, useEditorStore, type FileBuffer } from '../../src/renderer/src/stores/editor'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import {
  maxOpenBytes,
  type EditorApi,
  type FileText,
  type UnsavedFiles,
  type WatchedFile,
} from '../../src/shared/editor'
import { stateLimits } from '../../src/shared/state'
import type { CloseAnswer } from '../../src/shared/terminal'
import type { FileResult } from '../../src/shared/files'
import type { Project } from '../../src/shared/projects'
import { onWindows } from './mac-only'

const electron = vi.hoisted(() => ({ showMessageBoxSync: vi.fn() }))
vi.mock('electron', () => ({ dialog: { showMessageBoxSync: electron.showMessageBoxSync } }))

// Passes everything through. A test can act in the middle of a save: when it creates its
// temporary file, which is between its two looks at the file that it replaces, or at the very
// moment it moves that file into place.
const duringSave = vi.hoisted(() => ({
  writing: null as null | (() => void),
  committing: null as null | (() => void),
  /** A file system without hard links (exFAT, some network shares). */
  noHardLinks: false,
  /** Windows: moving a file over one that something holds open fails for a moment, with this code. */
  renameFails: { times: 0, code: 'EPERM' },
  renameCalls: 0,
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const interrupt = (step: 'writing' | 'committing'): void => {
    const run = duringSave[step]
    duringSave[step] = null
    run?.()
  }
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      if (args[1] === 'wx') interrupt('writing')
      return real.open(...args)
    },
    link: async (...args: Parameters<typeof real.link>) => {
      interrupt('committing')
      if (duringSave.noHardLinks) throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
      return real.link(...args)
    },
    rename: async (...args: Parameters<typeof real.rename>) => {
      interrupt('committing')
      duringSave.renameCalls += 1
      if (duringSave.renameFails.times-- > 0) {
        throw Object.assign(new Error('operation not permitted, rename'), { code: duringSave.renameFails.code })
      }
      return real.rename(...args)
    },
  }
})

const weather: Project = { id: 'w', root: '/p/weather', name: 'weather' }
const cash: Project = { id: 'c', root: '/p/cash', name: 'cash' }

describe('opening a file in the editor', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('window', { endurance: { projects: { close: async () => {} } } })
    useProjectsStore().show([weather, cash])
  })
  afterEach(() => vi.unstubAllGlobals())

  it('adds the file to the project and makes it the active one', () => {
    const editor = useEditorStore()

    editor.openFile(weather.id, '/p/weather/a.ts')
    editor.openFile(weather.id, '/p/weather/b.ts')

    expect(editor.stateOf(weather.id)).toEqual({
      openPaths: ['/p/weather/a.ts', '/p/weather/b.ts'],
      activePath: '/p/weather/b.ts',
    })
  })

  it('only activates a file that is open already', () => {
    const editor = useEditorStore()
    editor.openFile(weather.id, '/p/weather/a.ts')
    editor.openFile(weather.id, '/p/weather/b.ts')

    editor.openFile(weather.id, '/p/weather/a.ts')

    expect(editor.stateOf(weather.id)?.openPaths).toHaveLength(2)
    expect(editor.stateOf(weather.id)?.activePath).toBe('/p/weather/a.ts')
  })

  it('keeps the projects apart and does not switch between them', () => {
    const editor = useEditorStore()

    editor.openFile(cash.id, '/p/cash/a.ts')

    expect(editor.stateOf(weather.id)).toEqual({ openPaths: [], activePath: null })
    expect(editor.stateOf(cash.id)?.activePath).toBe('/p/cash/a.ts')
    expect(useProjectsStore().activeId).toBe(weather.id)
  })

  it('forgets the files of a closed project and ignores late requests for it', async () => {
    const editor = useEditorStore()
    editor.openFile(weather.id, '/p/weather/a.ts')

    await useProjectsStore().close(weather.id)
    editor.openFile(weather.id, '/p/weather/b.ts')

    expect(editor.stateOf(weather.id)).toBeUndefined()
    useProjectsStore().show([{ ...weather }])
    expect(editor.stateOf(weather.id)).toEqual({ openPaths: [], activePath: null })
  })
})

const bytes = (text: string): Buffer => Buffer.from(text, 'utf8')

describe('between bytes and text', () => {
  it.each([
    ['LF', 'a\nb\n', 'a\nb\n', 'lf', false],
    ['CRLF', 'a\r\nb\r\n', 'a\nb\n', 'crlf', false],
    ['CR', 'a\rb\r', 'a\nb\n', 'cr', false],
    ['mixed line breaks', 'a\r\nb\nc\r', 'a\r\nb\nc\r', 'mixed', false],
    ['a byte order mark', '\uFEFFa\r\nb', 'a\nb', 'crlf', true],
    ['two byte order marks', '\uFEFF\uFEFFa', '\uFEFFa', 'lf', true],
    ['no newline at the end', 'a\nb', 'a\nb', 'lf', false],
    ['empty lines at the end', 'a\n\n\n', 'a\n\n\n', 'lf', false],
    ['nothing at all', '', '', 'lf', false],
    ['characters beyond ASCII', 'Grüße 👋 \u2028 x\t \n', 'Grüße 👋 \u2028 x\t \n', 'lf', false],
  ])('keeps every byte of a file with %s', (_label, source, text, eol, bom) => {
    const decoded = decodeText(bytes(source))

    expect(decoded).toEqual({ text, eol, bom })
    expect(encodeText(decoded as FileText)).toEqual(bytes(source))
  })

  it('refuses what it could not write back', () => {
    expect(decodeText(Buffer.from([0x61, 0x00, 0x62]))).toBe('binary')
    expect(decodeText(Buffer.from([0x61, 0xff, 0x62])), 'Latin-1').toBe('not-utf8')
    expect(decodeText(Buffer.from([0xc3])), 'half a character').toBe('not-utf8')
    expect(encodeText({ text: 'a\uD800b', eol: 'lf', bom: false })).toBeNull()
  })

  it('writes new lines the way the file does them, without doubling a stray "\\r"', () => {
    expect(encodeText({ text: 'a\nb', eol: 'crlf', bom: false })).toEqual(bytes('a\r\nb'))
    expect(encodeText({ text: 'a\r\nb', eol: 'crlf', bom: false })).toEqual(bytes('a\r\nb'))
    expect(encodeText({ text: 'a\nb', eol: 'cr', bom: false })).toEqual(bytes('a\rb'))
  })
})

describe('language and indentation', () => {
  it.each([
    ['a.ts', 'TypeScript'],
    ['a.TSX', 'TypeScript'],
    ['App.vue', 'Vue'],
    ['a.scss', 'SCSS'],
    ['a.py', 'Python'],
    ['A.swift', 'Swift'],
    ['package.json', 'JSON'],
    ['README.md', 'Markdown'],
    ['Makefile', 'Text'],
    ['/x.ts/file', 'Text'],
  ])('reads %s as %s', (path, name) => {
    expect(languageOf(path).name).toBe(name)
  })

  it('indents the way the file does, else the way of the language', () => {
    expect(detectIndent('a {\n\tb\n\t\tc\n}', 2)).toBe('\t')
    expect(detectIndent('a:\n    b\n        c', 2)).toBe('    ')
    expect(detectIndent('/**\n * doc\n */\nx {\n  y\n}', 4)).toBe('  ')
    expect(detectIndent('a\nb', 4)).toBe('    ')
  })
})

describe('reloading a document', () => {
  /** Numbers that look random and are the same in every run. */
  function randomFrom(seed: number): (below: number) => number {
    let value = seed
    return (below) => {
      value = (value * 48271) % 2147483647
      return value % below
    }
  }

  it('ends up with exactly the text of the file, whatever changed', () => {
    const random = randomFrom(20)
    const pieces = ['a', 'b', ' ', '\n', '\n', '\r\n', '\r', '\t', 'const x = 1', '👋', '👍', 'é']
    const text = (): string =>
      Array.from({ length: random(40) }, () => pieces[random(pieces.length)]).join('')
    const wrong: unknown[] = []

    for (let round = 0; round < 500; round++) {
      const before = decodeText(bytes(text())) as FileText
      // Mostly the old text with a few places changed, as edits from outside are.
      const edited = [...(before.text + text())]
      for (let change = random(4); change > 0; change--) {
        edited.splice(random(edited.length + 1), random(5), ...text().slice(0, random(6)))
      }
      const source = random(5) === 0 ? text() : edited.join('')
      const after = decodeText(bytes(source)) as FileText
      const state = createEditorState('/p/a.ts', before)

      const result = state.update(replaceDocument(state, after)).state.doc

      if (!result.eq(documentOf(after)) || !encodeText({ ...after, text: result.toString() })?.equals(bytes(source))) {
        wrong.push({ before: before.text, after: after.text, result: result.toString() })
      }
    }

    expect(wrong.slice(0, 3)).toEqual([])
  })
})

// --- With real folders -------------------------------------------------------------------

interface Sandbox {
  registry: ProjectRegistry
  project: Project
  /** Absolute path below the project's root. */
  path: (name: string) => string
  /** A folder beside the project, not part of it. */
  outside: string
  put: (name: string, content: string | Buffer) => string
  read: (name: string) => Buffer
  /** Names in the project's root. */
  entries: () => string[]
  dispose: () => void
}

async function createSandbox(): Promise<Sandbox> {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-editor-')))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  const registry = createProjectRegistry()
  const project = await registry.open(root)
  const path = (name: string): string => join(root, name)
  return {
    registry,
    project,
    path,
    outside,
    put(name, content) {
      mkdirSync(dirname(path(name)), { recursive: true })
      writeFileSync(path(name), content)
      return path(name)
    },
    read: (name) => readFileSync(path(name)),
    entries: () => readdirSync(root).sort(),
    dispose: () => rmSync(base, { recursive: true, force: true }),
  }
}

const lf = (text: string): FileText => ({ text, eol: 'lf', bom: false })

describe('files on disk', () => {
  let box: Sandbox
  beforeEach(async () => {
    box = await createSandbox()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    box.dispose()
    vi.restoreAllMocks()
  })

  const read = (name: string) => readProjectFile(box.registry, box.project.id, box.path(name))
  const write = (name: string, content: FileText, expected: string | null) =>
    writeProjectFile(box.registry, box.project.id, box.path(name), content, expected)
  async function versionOf(name: string): Promise<string> {
    const file = await read(name)
    if (file.kind === 'missing' || file.version === null) throw new Error('no version')
    return file.version
  }

  it('reads text with what is needed to write it back, and a version of the bytes', async () => {
    box.put('a.ts', '\uFEFFone\r\ntwo\r\n')

    const first = await read('a.ts')
    utimesSync(box.path('a.ts'), new Date(0), new Date(0))
    const touched = await read('a.ts')

    expect(first).toMatchObject({ kind: 'text', text: 'one\ntwo\n', eol: 'crlf', bom: true })
    expect(touched).toEqual(first)
    box.put('a.ts', '\uFEFFone\r\ntwo!\r\n')
    expect(await versionOf('a.ts')).not.toBe((first as { version: string }).version)
  })

  it('refuses binary files, other encodings, large files and what is not a file', async () => {
    box.put('binary', Buffer.from([1, 0, 2]))
    box.put('latin1', Buffer.from([0x47, 0x72, 0xfc]))
    box.put('large', Buffer.alloc(maxOpenBytes + 1, 'a'))
    box.put('just-fits', Buffer.alloc(maxOpenBytes, 'a'))
    mkdirSync(box.path('folder'))
    // Opening a pipe for reading would normally wait for a writer, forever. Windows has no pipes
    // in the file system.
    if (!onWindows) execFileSync('/usr/bin/mkfifo', [box.path('pipe')])

    const reasons: Record<string, unknown> = {}
    for (const name of ['binary', 'latin1', 'large', 'folder', ...(onWindows ? [] : ['pipe'])]) {
      const file = await read(name)
      reasons[name] = file.kind === 'refused' ? file.reason : file.kind
    }

    expect(reasons).toEqual({
      binary: 'binary',
      latin1: 'not-utf8',
      large: 'too-large',
      folder: 'not-a-file',
      ...(onWindows ? {} : { pipe: 'not-a-file' }),
    })
    expect((await read('just-fits')).kind).toBe('text')
    expect((await read('nothing-here')).kind).toBe('missing')
  })

  it('gives no access outside of the project, through a link or not', async () => {
    writeFileSync(join(box.outside, 'secret'), 'secret')
    symlinkSync(join(box.outside, 'secret'), box.path('link'))

    const viaLink = await read('link')
    const direct = await readProjectFile(box.registry, box.project.id, join(box.outside, 'secret'))
    const saved = await write('link', lf('overwritten'), null)

    expect(viaLink).toEqual({ kind: 'refused', reason: 'no-access', version: null })
    expect(direct).toEqual({ kind: 'refused', reason: 'no-access', version: null })
    expect(saved).toEqual({ kind: 'failed', reason: 'no-access' })
    expect(readFileSync(join(box.outside, 'secret'), 'utf8')).toBe('secret')
  })

  it('saves the exact bytes and keeps the mode, leaving nothing else behind', async () => {
    box.put('run.sh', '\uFEFFecho 1\r\n')
    chmodSync(box.path('run.sh'), 0o754)
    const expected = await versionOf('run.sh')

    const result = await write(
      'run.sh',
      { text: 'echo 1\necho 2\n', eol: 'crlf', bom: true },
      expected,
    )

    expect(box.read('run.sh')).toEqual(bytes('\uFEFFecho 1\r\necho 2\r\n'))
    // Windows has no permission bits.
    if (!onWindows) expect(statSync(box.path('run.sh')).mode & 0o7777).toBe(0o754)
    expect(result).toEqual({ kind: 'saved', version: await versionOf('run.sh') })
    expect(box.entries()).toEqual(['run.sh'])
  })

  it('keeps a mode that the umask would take away', async () => {
    box.put('shared', 'a')
    chmodSync(box.path('shared'), 0o666)

    await write('shared', lf('b'), await versionOf('shared'))

    expect(statSync(box.path('shared')).mode & 0o7777).toBe(0o666)
  })

  it('writes through a link inside the project, which stays a link', async () => {
    box.put('real/target.ts', 'old')
    symlinkSync('real/target.ts', box.path('link.ts'))

    const result = await write('link.ts', lf('new'), await versionOf('link.ts'))

    expect(result.kind).toBe('saved')
    expect(lstatSync(box.path('link.ts')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(box.path('link.ts')).replaceAll('\\', '/')).toBe('real/target.ts')
    expect(box.read('real/target.ts').toString()).toBe('new')
  })

  it('replaces nothing that is not the expected version', async () => {
    box.put('a', 'first')
    const stale = await versionOf('a')
    box.put('a', 'changed outside')

    expect(await write('a', lf('mine'), stale)).toEqual({ kind: 'conflict' })
    expect(await write('a', lf('mine'), null), 'expected no file').toEqual({ kind: 'conflict' })
    expect(box.read('a').toString()).toBe('changed outside')
    expect(box.entries()).toEqual(['a'])
  })

  it('looks again right before replacing, for changes made while it was writing', async () => {
    box.put('a', 'first')
    const expected = await versionOf('a')

    duringSave.writing = () => box.put('a', 'written meanwhile')
    expect(await write('a', lf('mine'), expected)).toEqual({ kind: 'conflict' })
    expect(box.read('a').toString()).toBe('written meanwhile')

    duringSave.writing = () => box.put('new', 'appeared meanwhile')
    expect(await write('new', lf('mine'), null)).toEqual({ kind: 'conflict' })
    expect(box.read('new').toString()).toBe('appeared meanwhile')

    expect(box.entries()).toEqual(['a', 'new'])
  })

  it('creates a new file only if still none is there at the last moment', async () => {
    duringSave.committing = () => box.put('new', 'appeared at the last moment')

    expect(await write('new', lf('mine'), null)).toEqual({ kind: 'conflict' })

    expect(box.read('new').toString()).toBe('appeared at the last moment')
    expect(box.entries()).toEqual(['new'])
  })

  describe('where the file system has no hard links (IDE-149)', () => {
    beforeEach(() => {
      duringSave.noHardLinks = true
    })
    afterEach(() => {
      duringSave.noHardLinks = false
    })

    it('still creates a file, by moving it into place', async () => {
      expect((await write('new', lf('mine'), null)).kind).toBe('saved')

      expect(box.read('new').toString()).toBe('mine')
      expect(box.entries()).toEqual(['new'])
    })

    it('still refuses to replace a file that appeared at the last moment', async () => {
      duringSave.committing = () => box.put('new', 'appeared at the last moment')

      expect(await write('new', lf('mine'), null)).toEqual({ kind: 'conflict' })

      expect(box.read('new').toString()).toBe('appeared at the last moment')
      expect(box.entries()).toEqual(['new'])
    })
  })

  describe('where something holds the file for a moment, as on Windows (IDE-154)', () => {
    beforeEach(() => {
      duringSave.renameCalls = 0
    })
    afterEach(() => {
      duringSave.renameFails = { times: 0, code: 'EPERM' }
    })

    it.each(['EPERM', 'EBUSY', 'EACCES'])('saves after the move failed with %s once or twice', async (code) => {
      box.put('a', 'first')
      const expected = await versionOf('a')
      duringSave.renameFails = { times: 2, code }

      expect((await write('a', lf('second'), expected)).kind).toBe('saved')

      expect(box.read('a').toString()).toBe('second')
      expect(duringSave.renameCalls).toBe(3)
      expect(box.entries()).toEqual(['a'])
    })

    it('says that the file is busy, not that there is no access, if it stays held', async () => {
      box.put('a', 'first')
      const expected = await versionOf('a')
      duringSave.renameFails = { times: 100, code: 'EBUSY' }

      expect(await write('a', lf('second'), expected)).toEqual({ kind: 'failed', reason: 'busy' })

      expect(box.read('a').toString()).toBe('first')
      expect(box.entries()).toEqual(['a'])
    })

    it('takes a lasting EPERM for a held file only on Windows: elsewhere the file is locked', async () => {
      box.put('a', 'first')
      const expected = await versionOf('a')
      duringSave.renameFails = { times: 100, code: 'EPERM' }

      expect(await write('a', lf('second'), expected)).toEqual({
        kind: 'failed',
        reason: process.platform === 'win32' ? 'busy' : 'no-access',
      })
    })

    it('does not replace what the other program wrote while the save waited for it', async () => {
      box.put('a', 'first')
      const expected = await versionOf('a')
      duringSave.committing = () => box.put('a', 'written by the holder')
      duringSave.renameFails = { times: 1, code: 'EBUSY' }

      expect(await write('a', lf('mine'), expected)).toEqual({ kind: 'conflict' })

      expect(box.read('a').toString()).toBe('written by the holder')
      expect(box.entries()).toEqual(['a'])
    })
  })

  it('does not bring back a deleted file unless asked for no file', async () => {
    box.put('sub/a', 'first')
    const expected = await versionOf('sub/a')
    rmSync(box.path('sub'), { recursive: true })

    expect(await write('sub/a', lf('mine'), expected)).toEqual({ kind: 'conflict' })
    expect(box.entries()).toEqual([])

    expect((await write('sub/a', lf('mine'), null)).kind).toBe('saved')
    expect(box.read('sub/a').toString()).toBe('mine')
    expect(readdirSync(box.path('sub'))).toEqual(['a'])
  })

  it('leaves a read-only file as it is', async () => {
    box.put('a', 'keep')
    const expected = await versionOf('a')
    chmodSync(box.path('a'), 0o444)

    expect(await write('a', lf('mine'), expected)).toEqual({ kind: 'failed', reason: 'read-only' })
    expect(box.read('a').toString()).toBe('keep')
  })

  it.skipIf(onWindows)('reports a save that the file system rejects, and keeps the old file (not on Windows: chmod does not lock a folder)', async () => {
    box.put('sub/a', 'keep')
    const expected = await versionOf('sub/a')
    chmodSync(box.path('sub'), 0o555)
    try {
      expect(await write('sub/a', lf('mine'), expected)).toEqual({
        kind: 'failed',
        reason: 'no-access',
      })
      expect(box.read('sub/a').toString()).toBe('keep')
    } finally {
      chmodSync(box.path('sub'), 0o755)
    }
  })

  it.skipIf(onWindows)('never replaces a folder or a file it cannot read (not on Windows: chmod 000 does not hide a file)', async () => {
    mkdirSync(box.path('folder'))
    box.put('locked', 'keep')
    chmodSync(box.path('locked'), 0o000)
    try {
      expect(await write('folder', lf('x'), null)).toEqual({ kind: 'failed', reason: 'not-a-file' })
      expect(await write('locked', lf('x'), 'anything')).toEqual({
        kind: 'failed',
        reason: 'no-access',
      })
    } finally {
      chmodSync(box.path('locked'), 0o644)
    }
    expect(box.read('locked').toString()).toBe('keep')
  })

  it('recognizes its own save of a file that grew too large to open', async () => {
    box.put('a', 'small')
    const result = await write('a', lf('a'.repeat(maxOpenBytes + 1)), await versionOf('a'))

    expect(await read('a')).toEqual({
      kind: 'refused',
      reason: 'too-large',
      version: (result as { version: string }).version,
    })
  })
})

describe('watching files', () => {
  let box: Sandbox
  beforeEach(async () => {
    box = await createSandbox()
  })
  afterEach(() => box.dispose())

  async function setup(...names: string[]) {
    const reported: string[] = []
    const watcher = createFileWatcher(box.registry, ({ path }) => reported.push(path))
    watcher.watch(names.map((name) => ({ projectId: box.project.id, path: box.path(name) })))
    /** Two rounds: a change is reported once it stays the same. */
    const rounds = async (): Promise<string[]> => {
      await watcher.check()
      await watcher.check()
      return reported.splice(0)
    }
    await rounds()
    return { watcher, reported, rounds }
  }

  it('reports each file once after it was added, so that nothing slips through', async () => {
    box.put('a', '1')
    const reported: string[] = []
    const watcher = createFileWatcher(box.registry, ({ path }) => reported.push(path))
    watcher.watch([{ projectId: box.project.id, path: box.path('a') }])

    await watcher.check()
    expect(reported, 'without waiting for it to settle').toEqual([box.path('a')])
    await watcher.check()

    expect(reported).toEqual([box.path('a')])
  })

  it('stays quiet about files that do not change, also when the list is sent again', async () => {
    box.put('a', '1')
    const { watcher, rounds } = await setup('a')

    watcher.watch([{ projectId: box.project.id, path: box.path('a') }])

    expect(await rounds()).toEqual([])
  })

  it('notices a write, a replaced file, a deletion and the return', async () => {
    box.put('a', '1')
    const { rounds } = await setup('a')

    writeFileSync(box.path('a'), '22')
    expect(await rounds(), 'written in place').toEqual([box.path('a')])

    // How editors, formatters and Claude replace a file: same size and times, other file.
    box.put('a.tmp', '33')
    renameSync(box.path('a.tmp'), box.path('a'))
    expect(await rounds(), 'replaced as a whole').toEqual([box.path('a')])

    rmSync(box.path('a'))
    expect(await rounds(), 'deleted').toEqual([box.path('a')])

    box.put('a', '4')
    expect(await rounds(), 'back again').toEqual([box.path('a')])
  })

  it('notices a renamed folder and a link that points somewhere new', async () => {
    box.put('sub/a', '1')
    box.put('one', '1')
    box.put('two', '2')
    symlinkSync('one', box.path('link'))
    const { rounds } = await setup('sub/a', 'link')

    renameSync(box.path('sub'), box.path('moved'))
    expect(await rounds()).toEqual([box.path('sub/a')])

    rmSync(box.path('link'))
    symlinkSync('two', box.path('link'))
    expect(await rounds(), 'new target').toEqual([box.path('link')])

    writeFileSync(box.path('two'), 'changed')
    expect(await rounds(), 'the target changes, the link does not').toEqual([box.path('link')])
  })

  it('waits until a change has settled, but not forever', async () => {
    box.put('a', '')
    const { watcher, reported } = await setup('a')

    for (let size = 1; size <= 3; size++) {
      writeFileSync(box.path('a'), 'x'.repeat(size))
      await watcher.check()
    }
    expect(reported, 'still being written').toEqual([])

    writeFileSync(box.path('a'), 'x'.repeat(4))
    await watcher.check()
    expect(reported, 'never settles').toEqual([box.path('a')])
  })

  it('reports again after a write of the editor, even if the file is as reported before', async () => {
    const { watcher, rounds } = await setup('a')

    // The editor creates the file and it is gone again, before the watcher looks.
    watcher.recheck({ projectId: box.project.id, path: box.path('a') })

    expect(await rounds()).toEqual([box.path('a')])
    expect(await rounds()).toEqual([])
  })

  it('stops watching what leaves the list, and all files of a closed project', async () => {
    box.put('a', '1')
    box.put('b', '1')
    const { watcher, rounds } = await setup('a', 'b')

    watcher.watch([{ projectId: box.project.id, path: box.path('b') }])
    writeFileSync(box.path('a'), '22')
    writeFileSync(box.path('b'), '22')
    expect(await rounds()).toEqual([box.path('b')])

    watcher.forget(box.project.id)
    writeFileSync(box.path('b'), '333')
    expect(await rounds()).toEqual([])
  })
})

describe('watching files, looking only where it pays (IDE-181)', () => {
  let box: Sandbox
  beforeEach(async () => {
    box = await createSandbox()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    box.dispose()
  })

  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

  /** Real timers, but short ones: a round every 20 ms, the safety look every 400 ms. */
  function start(isWatched: boolean, ...names: string[]) {
    const reported: string[] = []
    const looks = vi.spyOn(box.registry, 'resolvePath')
    const watcher = createFileWatcher(box.registry, ({ path }) => reported.push(path), {
      intervalMs: 20,
      safetyMs: 400,
      isWatched: () => isWatched,
    })
    const files = names.map((name) => ({ projectId: box.project.id, path: box.path(name) }))
    return { watcher, reported, looks, files, watch: () => watcher.watch(files) }
  }

  it('looks at a file the file watcher covers only now and then, and at once when it reports a change', async () => {
    box.put('a', '1')
    const { watcher, reported, looks, watch } = start(true, 'a')
    watch()
    await wait(200)
    expect(reported, 'first sight').toEqual([box.path('a')])
    reported.length = 0

    looks.mockClear()
    await wait(300)
    // Without events: nothing before the safety look at 400 ms.
    expect(looks.mock.calls.length, 'looks without an event').toBeLessThanOrEqual(1)

    writeFileSync(box.path('a'), '22')
    watcher.changed(box.project.id, 'unrelated.txt')
    await wait(120)
    expect(reported, 'an event for another path').toEqual([])
    watcher.changed(box.project.id, 'a')
    await wait(250)
    expect(reported, 'an event for the file').toEqual([box.path('a')])
    watcher.focus(null)
  })

  it('takes an event for a folder above the file, and one without a path, for the file', async () => {
    box.put('sub/a', '1')
    const { watcher, reported, watch } = start(true, 'sub/a')
    watch()
    await wait(200)
    reported.length = 0

    renameSync(box.path('sub'), box.path('moved'))
    watcher.changed(box.project.id, 'sub')
    await wait(250)
    expect(reported).toEqual([box.path('sub/a')])

    reported.length = 0
    mkdirSync(box.path('sub'))
    writeFileSync(box.path('sub/a'), 'back')
    watcher.changed(box.project.id, null)
    await wait(250)
    expect(reported).toEqual([box.path('sub/a')])
    watcher.focus(null)
  })

  it('does not normalize the name of every open file for every event of a build (IDE-187)', async () => {
    const names = Array.from({ length: 20 }, (_, index) => `file-${index}`)
    for (const name of names) box.put(name, '1')
    const { watcher, reported, watch } = start(true, ...names)
    watch()
    await wait(200)
    reported.length = 0

    const normalize = vi.spyOn(String.prototype, 'normalize')
    for (let event = 0; event < 1000; event++) watcher.changed(box.project.id, `dist/chunk-${event}.js`)
    const calls = normalize.mock.calls.length
    normalize.mockRestore()

    // One for the name of the event; the names of the files are worked out when they are looked at.
    expect(calls).toBeLessThanOrEqual(1000)
    // And an event for one of the files is still taken for it.
    writeFileSync(box.path('file-3'), '22')
    watcher.changed(box.project.id, 'file-3')
    await wait(250)
    expect(reported).toEqual([box.path('file-3')])
    watcher.focus(null)
  })

  it('looks at every round where there is no file watcher, as before', async () => {
    box.put('a', '1')
    const { watcher, reported, looks, watch } = start(false, 'a')
    watch()
    await wait(200)
    reported.length = 0
    looks.mockClear()

    writeFileSync(box.path('a'), '22')
    await wait(250)

    expect(reported, 'noticed without any event').toEqual([box.path('a')])
    expect(looks.mock.calls.length, 'looks every round').toBeGreaterThan(5)
    watcher.focus(null)
  })

  it('keeps looking at a file that is gone, so that its return is noticed', async () => {
    box.put('a', '1')
    const { watcher, reported, looks, watch } = start(true, 'a')
    watch()
    await wait(200)
    rmSync(box.path('a'))
    watcher.changed(box.project.id, 'a')
    await wait(250)
    expect(reported, 'the deletion').toEqual([box.path('a'), box.path('a')])
    reported.length = 0
    looks.mockClear()
    await wait(250)
    expect(looks.mock.calls.length, 'looks every round while it is gone').toBeGreaterThan(5)

    writeFileSync(box.path('a'), 'back')
    await wait(250)

    expect(reported, 'back without an event').toEqual([box.path('a')])
    watcher.focus(null)
  })

  it('looks at nothing while no project is in view, and catches up when one is', async () => {
    box.put('a', '1')
    const { watcher, reported, looks, watch } = start(false, 'a')
    watch()
    await wait(200)
    reported.length = 0

    watcher.focus(null)
    await wait(60)
    looks.mockClear()
    writeFileSync(box.path('a'), '22')
    await wait(300)
    expect(looks, 'no look while hidden').not.toHaveBeenCalled()
    expect(reported).toEqual([])

    watcher.focus(box.project.id)
    await wait(250)
    expect(reported, 'reported at once when shown').toEqual([box.path('a')])
    watcher.focus(null)
  })

  it('looks only at the files of the project in view', async () => {
    box.put('a', '1')
    const second = await box.registry.open(box.outside)
    writeFileSync(join(box.outside, 'b'), '1')
    const { watcher, reported, looks } = start(false)
    watcher.watch([
      { projectId: box.project.id, path: box.path('a') },
      { projectId: second.id, path: join(box.outside, 'b') },
    ])
    await wait(200)
    reported.length = 0

    watcher.focus(second.id)
    await wait(60)
    looks.mockClear()
    writeFileSync(box.path('a'), '22')
    writeFileSync(join(box.outside, 'b'), '22')
    await wait(250)

    expect(reported).toEqual([join(box.outside, 'b')])
    expect(looks.mock.calls.every(([projectId]) => projectId === second.id)).toBe(true)

    watcher.focus(box.project.id)
    await wait(250)
    expect(reported).toEqual([join(box.outside, 'b'), box.path('a')])
    watcher.focus(null)
  })
})

describe('the IPC of the editor', () => {
  function register() {
    const channels = new Map<string, { guards: ((value: unknown) => boolean)[] }>()
    registerEditorIpc({
      ipc: {
        handle: (channel: string, guards: ((value: unknown) => boolean)[]) => {
          channels.set(channel, { guards })
        },
        on: (channel: string, guards: ((value: unknown) => boolean)[]) => {
          channels.set(channel, { guards })
        },
      },
      send: () => {},
      projects: createProjectRegistry(),
      window: () => null,
    } as unknown as MainContext)
    const accepts = (channel: string, ...args: unknown[]): boolean => {
      const guards = channels.get(channel)?.guards ?? []
      return guards.length === args.length && guards.every((guard, i) => guard(args[i]))
    }
    return { channels, accepts }
  }

  it('accepts only arguments of the right shape', () => {
    const { channels, accepts } = register()
    const content = { text: 'a', eol: 'lf', bom: false }

    expect([...channels.keys()].sort()).toEqual([
      'editor:focus',
      'editor:open-external',
      'editor:read',
      'editor:read-image',
      'editor:report-unsaved',
      'editor:saved-all',
      'editor:watch',
      'editor:write',
    ])
    expect(accepts('editor:report-unsaved', [])).toBe(true)
    expect(accepts('editor:report-unsaved', [{ projectId: 'id', files: ['a.ts'] }])).toBe(true)
    expect(accepts('editor:report-unsaved', [{ projectId: 'id', files: [1] }])).toBe(false)
    expect(accepts('editor:report-unsaved', [{ files: [] }])).toBe(false)
    expect(accepts('editor:saved-all', 7, true)).toBe(true)
    expect(accepts('editor:saved-all', 7)).toBe(false)
    expect(accepts('editor:saved-all', '7', true)).toBe(false)
    expect(accepts('editor:read', 'id', '/p')).toBe(true)
    expect(accepts('editor:read', 'id', 7)).toBe(false)
    expect(accepts('editor:focus', 'id')).toBe(true)
    expect(accepts('editor:focus', null)).toBe(true)
    expect(accepts('editor:focus', 7)).toBe(false)
    expect(accepts('editor:read-image', 'id', '/p/a.png')).toBe(true)
    expect(accepts('editor:read-image', 'id', 7)).toBe(false)
    expect(accepts('editor:read-image', 'id')).toBe(false)
    expect(accepts('editor:open-external', 'https://example.com')).toBe(true)
    expect(accepts('editor:open-external', 7)).toBe(false)
    expect(accepts('editor:open-external')).toBe(false)
    expect(accepts('editor:write', 'id', '/p', content, null)).toBe(true)
    expect(accepts('editor:write', 'id', '/p', content, 'v1')).toBe(true)
    expect(accepts('editor:write', 'id', '/p', content, undefined), 'no version').toBe(false)
    expect(accepts('editor:write', 'id', '/p', { ...content, eol: 'other' }, null)).toBe(false)
    expect(accepts('editor:write', 'id', '/p', { ...content, bom: 1 }, null)).toBe(false)
    expect(accepts('editor:write', 'id', '/p', 'a', null)).toBe(false)
    expect(accepts('editor:watch', [])).toBe(true)
    expect(accepts('editor:watch', [{ projectId: 'id', path: '/p' }])).toBe(true)
    expect(accepts('editor:watch', [{ projectId: 'id' }])).toBe(false)
    expect(accepts('editor:watch', [null])).toBe(false)
  })

  // Every watched file is looked up and stat-ed every 300 ms (IDE-142).
  it('watches a bounded number of files, with paths that can exist', () => {
    const { accepts } = register()
    const file = { projectId: 'id', path: '/p/a' }

    expect(accepts('editor:watch', Array.from({ length: maxWatchedFiles }, () => file))).toBe(true)
    expect(accepts('editor:watch', Array.from({ length: maxWatchedFiles + 1 }, () => file))).toBe(false)
    expect(accepts('editor:watch', [{ ...file, path: `/${'a'.repeat(stateLimits.pathLength)}` }])).toBe(false)
  })
})

const noAppearance = { current: 'system' as const, choose: () => {} }

describe('the application menu', () => {
  const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    template.flatMap((item) => (Array.isArray(item.submenu) ? [item, ...items(item.submenu)] : [item]))

  it('lets the user choose light or dark, and shows what is chosen', () => {
    const choose = vi.fn()
    const all = items(applicationMenuTemplate(() => {}, () => {}, { current: 'dark', choose }))

    const radios = all.filter((item) => item.id?.startsWith('appearance-'))
    expect(radios.map((item) => [item.id, item.label, item.checked])).toEqual([
      ['appearance-system', 'Automatisch (wie das System)', false],
      ['appearance-light', 'Hell', false],
      ['appearance-dark', 'Dunkel', true],
    ])
    for (const item of radios) (item.click as () => void)()
    expect(choose.mock.calls).toEqual([['system'], ['light'], ['dark']])
  })

  it('has the developer tools only for the app that is built, not for the packaged one (IDE-142)', () => {
    const roles = (developerTools: boolean): (string | undefined)[] =>
      items(
        applicationMenuTemplate(() => {}, () => {}, noAppearance, undefined, 'darwin', undefined, undefined, undefined, developerTools),
      ).map((item) => item.role)

    expect(roles(true)).toContain('toggleDevTools')
    expect(roles(false)).not.toContain('toggleDevTools')
    expect(roles(false)).toContain('resetZoom')
  })

  it('gives ⌘W to the file tab and keeps the standard menus', () => {
    const closeTab = vi.fn()
    const all = items(applicationMenuTemplate(closeTab, () => {}, noAppearance))

    const commandW = all.filter((item) => item.accelerator === 'CmdOrCtrl+W')
    expect(commandW.map((item) => item.label)).toEqual(['Tab schließen'])
    ;(commandW[0]?.click as () => void)()
    expect(closeTab).toHaveBeenCalledOnce()
    expect(all.find((item) => item.role === 'close')?.accelerator).toBe('Shift+CmdOrCtrl+W')
    expect(all.map((item) => item.role)).toEqual(
      expect.arrayContaining(['about', 'quit', 'editMenu', 'windowMenu']),
    )
    expect(all.map((item) => item.role), 'the default File menu has its own ⌘W').not.toContain(
      'fileMenu',
    )
  })

  // IDE-188
  it('searches for updates on request, and keeps the switch for the automatic search', () => {
    const check = vi.fn()
    const setAuto = vi.fn()
    const build = (auto: boolean, platform: NodeJS.Platform) =>
      items(
        applicationMenuTemplate(() => {}, () => {}, noAppearance, undefined, platform, {
          auto,
          check,
          setAuto,
        }),
      )

    for (const platform of ['darwin', 'linux'] as const) {
      const all = build(true, platform)
      const manual = all.find((item) => item.id === 'check-for-updates')
      const automatic = all.find((item) => item.id === 'auto-update')
      expect([manual?.label, automatic?.label, automatic?.type]).toEqual([
        'Nach Updates suchen…',
        'Automatisch nach Updates suchen',
        'checkbox',
      ])
      expect(automatic?.checked).toBe(true)
      expect(build(false, platform).find((item) => item.id === 'auto-update')?.checked).toBe(false)
      ;(manual?.click as () => void)()
      // What the checkbox shows after the click is what is chosen.
      ;(automatic?.click as (item: { checked: boolean }) => void)({ checked: false })
    }

    expect(check).toHaveBeenCalledTimes(2)
    expect(setAuto.mock.calls).toEqual([[false], [false]])
  })
})

describe('reloading from the menu', () => {
  const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    template.flatMap((item) => (Array.isArray(item.submenu) ? [item, ...items(item.submenu)] : [item]))

  it('goes through the app, which can ask first, and keeps the rest of the view menu', () => {
    const reload = vi.fn()
    const all = items(applicationMenuTemplate(() => {}, reload, noAppearance))

    // Electron's own items reload at once.
    const roles = all.map((item) => item.role)
    expect(roles).not.toContain('viewMenu')
    expect(roles).not.toContain('reload')
    expect(roles).not.toContain('forceReload')
    expect(roles).toEqual(
      expect.arrayContaining([
        'toggleDevTools',
        'resetZoom',
        'zoomIn',
        'zoomOut',
        'togglefullscreen',
      ]),
    )
    for (const accelerator of ['CmdOrCtrl+R', 'Shift+CmdOrCtrl+R']) {
      const found = all.find((item) => item.accelerator === accelerator)
      ;(found?.click as (() => void) | undefined)?.()
    }
    expect(reload.mock.calls).toEqual([[false], [true]])
  })
})

describe('leaving the page with unsaved text', () => {
  function unload(
    choice: number,
    minimized = false,
    onKept: () => void = () => {},
    approved = false,
  ) {
    let handler: ((event: { preventDefault(): void }) => void) | undefined
    const window = {
      isMinimized: () => minimized,
      restore: vi.fn(),
      webContents: {
        on: (name: string, listener: typeof handler) => {
          if (name === 'will-prevent-unload') handler = listener
        },
      },
    }
    electron.showMessageBoxSync.mockReturnValue(choice)
    askBeforeDiscarding(window as unknown as Parameters<typeof askBeforeDiscarding>[0], onKept)
    // What the question before closing the window said (IDE-192).
    if (approved) approveDiscarding(window.webContents as unknown as WebContents)
    const preventDefault = vi.fn()
    handler?.({ preventDefault })
    return { preventDefault, restore: window.restore }
  }

  // IDE-192: closing the window asked already, with the files in it; the page must not ask again.
  it('does not ask a second time after "Ohne Speichern" was chosen for the window', () => {
    electron.showMessageBoxSync.mockClear()

    const { preventDefault } = unload(0, false, () => {}, true)

    expect(electron.showMessageBoxSync).not.toHaveBeenCalled()
    expect(preventDefault, 'the page may go').toHaveBeenCalledOnce()
  })

  // IDE-188: an update that restarts the app is called off by this question; the updater learns it.
  it('tells when the user keeps the page', () => {
    const kept = vi.fn()

    unload(1, false, kept)
    expect(kept).not.toHaveBeenCalled()
    unload(0, false, kept)
    expect(kept).toHaveBeenCalledOnce()
  })

  it('brings a minimized window back, so that the question can be seen', () => {
    expect(unload(0, true).restore).toHaveBeenCalledOnce()
    expect(unload(0).restore).not.toHaveBeenCalled()
  })

  it('lets the page go only if the user chooses to discard', () => {
    expect(unload(0).preventDefault).not.toHaveBeenCalled()
    expect(unload(1).preventDefault).toHaveBeenCalledOnce()
    expect(electron.showMessageBoxSync).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ buttons: ['Abbrechen', 'Verwerfen'], defaultId: 0, cancelId: 0 }),
    )
  })
})

// --- The store, against real files -------------------------------------------------------

describe('editor store with files', () => {
  let box: Sandbox
  let changed: (file: WatchedFile) => void
  let closeTabRequest: () => void
  let saveAllRequest: (id: number) => void
  let reported: UnsavedFiles[]
  let confirmClose: ReturnType<typeof vi.fn<(id: string, unsaved: readonly string[]) => Promise<CloseAnswer>>>
  let stopClosing: () => void
  let watched: WatchedFile[]
  let unload: ((event: BeforeUnloadEvent) => void) | undefined
  let bridge: EditorApi
  let page: { querySelector: () => null; hidden: boolean }
  let visibility: () => void

  beforeEach(async () => {
    box = await createSandbox()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    watched = []
    unload = undefined
    bridge = {
      read: vi.fn((id: string, path: string) => readProjectFile(box.registry, id, path)),
      readImage: vi.fn<EditorApi['readImage']>(),
      openExternal: vi.fn<EditorApi['openExternal']>(),
      write: vi.fn<EditorApi['write']>((id, path, content, expected) =>
        writeProjectFile(box.registry, id, path, content, expected),
      ),
      watch: vi.fn(async (files: WatchedFile[]) => {
        watched = files
      }),
      focus: vi.fn(),
      onChanged: (listener) => {
        changed = listener
        return () => {}
      },
      onCloseTab: (listener) => {
        closeTabRequest = listener
        return () => {}
      },
      reportUnsaved: vi.fn((list) => {
        reported = list
      }),
      onSaveAll: (listener) => {
        saveAllRequest = listener
        return () => {}
      },
      answerSaveAll: vi.fn(),
    }
    confirmClose = vi.fn(async () => 'cancel' as const)
    setActivePinia(createPinia())
    page = { querySelector: () => null, hidden: false }
    visibility = () => {}
    vi.stubGlobal('document', page)
    vi.stubGlobal('window', {
      endurance: {
        editor: bridge,
        projects: { close: async () => {} },
        terminal: { confirmCloseProject: confirmClose },
      },
      addEventListener: (name: string, listener: typeof unload) => {
        if (name === 'beforeunload') unload = listener
        if (name === 'visibilitychange') visibility = listener as unknown as () => void
      },
      removeEventListener: () => {},
    })
    useProjectsStore().show([box.project])
    useEditorStore().connect()
    stopClosing = useClosingStore().connect()
  })
  afterEach(() => {
    stopClosing()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    box.dispose()
  })

  const store = () => useEditorStore()
  const id = (): string => box.project.id

  /** Opens a tab and waits until its file is there. */
  async function open(name: string): Promise<FileBuffer> {
    store().openFile(id(), box.path(name))
    const buffer = store().ensureBuffer(id(), box.path(name))
    if (!buffer) throw new Error('no buffer')
    await vi.waitFor(() => expect(buffer.status).not.toBe('loading'))
    return buffer
  }
  function documentIn(buffer: FileBuffer) {
    const state = store().stateOfBuffer(buffer)
    if (!state) throw new Error('not loaded')
    return state
  }
  const textOf = (buffer: FileBuffer): string => documentIn(buffer).doc.toString()
  /** What typing does: the view reports the new state to the store. */
  function type(buffer: FileBuffer, insert: string, from: number, to = from): void {
    const state = documentIn(buffer)
    store().sync(
      buffer,
      state.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length } })
        .state,
    )
  }
  function placeCursor(buffer: FileBuffer, anchor: number): void {
    store().sync(buffer, documentIn(buffer).update({ selection: { anchor } }).state)
  }
  function history(command: typeof undo, buffer: FileBuffer): void {
    command({
      state: documentIn(buffer),
      dispatch: (transaction) => store().sync(buffer, transaction.state),
    })
  }
  /** The main process says that a file may have changed; waits for the editor to look. */
  async function notice(buffer: FileBuffer): Promise<void> {
    const reads = vi.mocked(bridge.read).mock.calls.length
    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(vi.mocked(bridge.read).mock.calls.length).toBeGreaterThan(reads))
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  async function answerWith(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
    await vi.waitFor(() => expect(store().prompt).not.toBeNull())
    store().answer(choice)
  }
  const unloadBlocked = (): boolean => {
    const preventDefault = vi.fn()
    unload?.({ preventDefault } as unknown as BeforeUnloadEvent)
    return preventDefault.mock.calls.length > 0
  }

  it('reads a file when its tab is shown, and watches it from before that', async () => {
    box.put('a.ts', 'one\r\n')
    store().openFile(id(), box.path('a.ts'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(bridge.read, 'only opened, not shown yet').not.toHaveBeenCalled()

    const buffer = await open('a.ts')

    expect(textOf(buffer)).toBe('one\n')
    expect(buffer).toMatchObject({ status: 'ready', dirty: false, line: 1, column: 1 })
    expect(watched).toEqual([{ projectId: id(), path: box.path('a.ts') }])
    expect(vi.mocked(bridge.watch).mock.invocationCallOrder.at(-1)).toBeLessThan(
      vi.mocked(bridge.read).mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('gives a file the syntax of its language once the pack has loaded (IDE-186)', async () => {
    box.put('a.py', 'def f():\n    return 1\n')
    box.put('b.py', 'x = 1\n')
    const first = await open('a.py')

    await vi.waitFor(() => expect(documentIn(first).facet(language)?.name).toBe('python'))
    expect(syntaxTree(documentIn(first)).length, 'and the text is parsed').toBe(documentIn(first).doc.length)

    // The pack is there now: the next file of that language has it from the start.
    const second = await open('b.py')
    expect(documentIn(second).facet(language)?.name).toBe('python')
  })

  it('says why a file cannot be shown, and shows it once it can', async () => {
    box.put('a', Buffer.from([0, 1]))
    const binary = await open('a')
    const missing = await open('b')

    expect(binary).toMatchObject({ status: 'refused', refusal: 'binary' })
    expect(missing).toMatchObject({ status: 'refused', refusal: 'missing' })

    box.put('b', 'there now')
    await notice(missing)
    expect(textOf(missing)).toBe('there now')
  })

  it('tracks unsaved changes, also back to none by undo', async () => {
    box.put('a', 'abc')
    const buffer = await open('a')
    placeCursor(buffer, 3)

    type(buffer, 'd\nef', 3)
    expect(buffer).toMatchObject({ dirty: true, line: 2, column: 3 })

    history(undo, buffer)
    expect(buffer.dirty).toBe(false)
  })

  it('saves in the format of the file, and its own save is no change from outside', async () => {
    box.put('a', '\uFEFFone\r\n')
    const buffer = await open('a')
    type(buffer, 'two\n', 4)

    expect(await store().save(id(), box.path('a'))).toBe(true)
    // The watcher sees our own write like any other.
    await notice(buffer)
    type(buffer, '3', 0)
    await notice(buffer)

    expect(box.read('a')).toEqual(bytes('\uFEFFone\r\ntwo\r\n'))
    expect(buffer).toMatchObject({ disk: null, dirty: true, saveFailure: null })
    expect(textOf(buffer)).toBe('3one\ntwo\n')
  })

  it('keeps what is typed while a save runs as unsaved, without a conflict', async () => {
    box.put('a', 'a')
    const buffer = await open('a')
    type(buffer, 'b', 1)
    let release = (): void => {}
    vi.mocked(bridge.write).mockImplementationOnce(async (projectId, path, content, expected) => {
      const result = await writeProjectFile(box.registry, projectId, path, content, expected)
      await new Promise<void>((resolve) => (release = resolve))
      return result
    })

    const saving = store().save(id(), box.path('a'))
    await vi.waitFor(() => expect(box.read('a').toString()).toBe('ab'))
    type(buffer, 'c', 2)
    // The news of the new bytes arrives before the answer of the save.
    changed({ projectId: id(), path: box.path('a') })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(buffer.disk, 'the news is looked at after the save').toBeNull()
    release()

    expect(await saving, 'not everything is saved').toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(buffer).toMatchObject({ disk: null, dirty: true })
    expect(textOf(buffer)).toBe('abc')
  })

  it('reloads a clean buffer, keeping the cursor, as a step that undo takes back', async () => {
    box.put('a', 'one\ntwo\nthree\n')
    const buffer = await open('a')
    placeCursor(buffer, 'one\ntwo\nth'.length)

    box.put('a', 'zero\none\ntwo\nthree\nfour\n')
    await notice(buffer)

    expect(textOf(buffer)).toBe('zero\none\ntwo\nthree\nfour\n')
    expect(buffer).toMatchObject({ dirty: false, disk: null, line: 4, column: 3 })

    history(undo, buffer)
    expect(textOf(buffer)).toBe('one\ntwo\nthree\n')
    expect(buffer.dirty).toBe(true)
    history(redo, buffer)
    expect(buffer.dirty).toBe(false)
  })

  it('keeps only the latest steps of reloads from outside in the history (IDE-185)', async () => {
    box.put('a', 'start\n')
    const buffer = await open('a')
    const rewrites = maxReloadSteps * 2 + 5

    for (let index = 1; index <= rewrites; index++) {
      box.put('a', `version ${index}\n`)
      await notice(buffer)
    }
    expect(textOf(buffer)).toBe(`version ${rewrites}\n`)

    // The last one can be taken back, and so can some before it, but not all.
    history(undo, buffer)
    expect(textOf(buffer)).toBe(`version ${rewrites - 1}\n`)
    let steps = 1
    for (;;) {
      const before = textOf(buffer)
      history(undo, buffer)
      if (textOf(buffer) === before) break
      steps++
    }
    expect(steps).toBeGreaterThan(1)
    expect(steps).toBeLessThanOrEqual(maxReloadSteps)
  })

  it('does not compare the whole text again at every cursor step, also after a reload (IDE-185)', async () => {
    box.put('a', 'one\ntwo\n')
    const buffer = await open('a')
    box.put('a', 'one\ntwo\nthree\n')
    await notice(buffer)
    // Both kinds of text that the editor holds: a single piece and a tree of pieces.
    const compared = [
      vi.spyOn(Object.getPrototypeOf(Text.of(['a'])), 'eq'),
      vi.spyOn(Object.getPrototypeOf(Text.of(Array.from({ length: 1000 }, () => 'x'))), 'eq'),
    ]

    placeCursor(buffer, 2)
    placeCursor(buffer, 5)

    expect(compared.map((spy) => spy.mock.calls.length)).toEqual([0, 0])
    expect(buffer.dirty).toBe(false)
    type(buffer, 'x', 0)
    expect(buffer.dirty).toBe(true)
  })

  it('does not drop the history of typed text when the file is reloaded only a few times (IDE-185)', async () => {
    box.put('a', 'abc')
    const buffer = await open('a')
    type(buffer, 'x', 3)
    await store().save(id(), box.path('a'))
    box.put('a', 'abcx and more')
    await notice(buffer)

    history(undo, buffer)
    expect(textOf(buffer)).toBe('abcx')
    history(undo, buffer)
    expect(textOf(buffer)).toBe('abc')
  })

  it('takes over other line breaks and a byte order mark from outside', async () => {
    box.put('a', 'a\nb\n')
    const buffer = await open('a')

    box.put('a', '\uFEFFa\r\nb\r\n')
    await notice(buffer)
    type(buffer, 'c\n', 4)
    await store().save(id(), box.path('a'))

    expect(box.read('a')).toEqual(bytes('\uFEFFa\r\nb\r\nc\r\n'))
  })

  it('keeps the bytes of a file that comes to mix its line breaks, and stops to', async () => {
    box.put('a', 'a\nb\n')
    const buffer = await open('a')

    box.put('a', 'a\r\nb\nc\r\n')
    await notice(buffer)
    // Pasted text keeps its line breaks as they are while the file mixes them.
    type(buffer, 'P\r\nQ', 0)
    await store().save(id(), box.path('a'))
    expect(box.read('a')).toEqual(bytes('P\r\nQa\r\nb\nc\r\n'))

    box.put('a', 'a\nb\n')
    await notice(buffer)
    expect(textOf(buffer)).toBe('a\nb\n')
    // And take the ones of the file once it does not mix them anymore.
    type(buffer, 'R\r\nS', 0)
    await store().save(id(), box.path('a'))
    expect(box.read('a')).toEqual(bytes('R\nSa\nb\n'))
  })

  it('never overwrites a change from outside: the user has to choose', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)

    box.put('a', 'theirs')
    await notice(buffer)

    expect(buffer.disk?.kind).toBe('changed')
    expect(textOf(buffer)).toBe('mine base')
    expect(await store().save(id(), box.path('a'))).toBe(false)
    expect(box.read('a').toString()).toBe('theirs')

    await store().keepMine(id(), box.path('a'))
    expect(box.read('a').toString()).toBe('mine base')
    expect(buffer).toMatchObject({ disk: null, dirty: false })
  })

  it('checks again when saving, before the watcher has noticed anything', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)
    box.put('a', 'theirs')

    expect(await store().save(id(), box.path('a'))).toBe(false)

    expect(box.read('a').toString()).toBe('theirs')
    expect(buffer.disk?.kind).toBe('changed')
    expect(buffer.dirty).toBe(true)
  })

  it('asks again if the file changes once more before the choice takes effect', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)
    box.put('a', 'theirs')
    await notice(buffer)
    box.put('a', 'theirs, newer')

    await store().keepMine(id(), box.path('a'))

    expect(box.read('a').toString()).toBe('theirs, newer')
    expect(buffer.disk?.kind).toBe('changed')
  })

  it('loads the file on request, and undo brings the own text back', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)
    box.put('a', 'theirs')
    await notice(buffer)

    await store().takeDisk(id(), box.path('a'))

    expect(textOf(buffer)).toBe('theirs')
    expect(buffer).toMatchObject({ disk: null, dirty: false })
    history(undo, buffer)
    expect(textOf(buffer)).toBe('mine base')
    expect(buffer.dirty).toBe(true)
  })

  it('ends the conflict by itself if there is nothing left to decide', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)
    box.put('a', 'theirs')
    await notice(buffer)

    box.put('a', 'base')
    await notice(buffer)
    expect(buffer, 'back to what it was').toMatchObject({ disk: null, dirty: true })

    box.put('a', 'mine base')
    await notice(buffer)
    expect(buffer, 'the same as in the editor').toMatchObject({ disk: null, dirty: false })
  })

  it('keeps the text of a deleted file and creates it again only on request', async () => {
    box.put('a', 'precious')
    const buffer = await open('a')

    rmSync(box.path('a'))
    await notice(buffer)

    expect(buffer.disk).toEqual({ kind: 'deleted' })
    expect(textOf(buffer)).toBe('precious')
    expect(isUnsaved(buffer), 'nothing was typed (IDE-189)').toBe(false)
    expect(await store().save(id(), box.path('a'))).toBe(false)
    expect(box.entries()).toEqual([])

    await store().keepMine(id(), box.path('a'))
    expect(box.read('a').toString()).toBe('precious')
    expect(buffer.disk).toBeNull()
  })

  it('counts a deleted file as unsaved only if text was typed into it (IDE-189)', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    const untouched = await open('a')
    const typed = await open('b')
    type(typed, 'x', 0)

    rmSync(box.path('a'))
    rmSync(box.path('b'))
    await notice(untouched)
    await notice(typed)

    expect(isUnsaved(untouched)).toBe(false)
    expect(isUnsaved(typed)).toBe(true)
    expect(unloadBlocked(), 'the typed text asks').toBe(true)
    expect(await store().unsavedFiles(id())).toEqual([box.path('b')])
    expect(await store().closeFile(id(), box.path('a')), 'closes without a question').toBe(true)
    expect(store().prompt).toBeNull()
  })

  describe('trashed in the tree (IDE-189)', () => {
    it('closes the tabs without typed text below the path, and keeps the typed ones', async () => {
      box.put('a', 'a')
      box.put('dir/b', 'b')
      box.put('dir/c', 'c')
      box.put('d', 'd')
      await open('a')
      await open('dir/b')
      const typed = await open('dir/c')
      await open('d')
      type(typed, 'x', 0)
      rmSync(box.path('dir'), { recursive: true })

      await store().trashed(id(), box.path('dir'))
      // The reading that follows ends before the test does.
      await vi.waitFor(() => expect(typed.disk).toEqual({ kind: 'deleted' }))

      expect(store().stateOf(id())?.openPaths).toEqual([
        box.path('a'),
        box.path('dir/c'),
        box.path('d'),
      ])
      expect(typed.trashed).toBe(true)
      expect(textOf(typed)).toBe('xc')
    })

    it('closes the tab of a trashed file, also one that was never read', async () => {
      box.put('a', 'a')
      box.put('b', 'b')
      await open('a')
      store().restoreTabs(id(), [{ path: box.path('b'), cursor: null, scroll: null }], null)

      await store().trashed(id(), box.path('a'))
      await store().trashed(id(), box.path('b'))

      expect(store().stateOf(id())?.openPaths).toEqual([])
      expect(watched).toEqual([])
    })

    it('says that typed text of a trashed file lies in the Trash, and still saves it', async () => {
      box.put('a', 'a')
      const buffer = await open('a')
      type(buffer, 'x', 0)
      rmSync(box.path('a'))
      await store().trashed(id(), box.path('a'))
      await vi.waitFor(() => expect(buffer.disk).toEqual({ kind: 'deleted' }))

      expect(buffer.trashed).toBe(true)
      expect(isUnsaved(buffer)).toBe(true)

      await store().keepMine(id(), box.path('a'))
      expect(box.read('a').toString()).toBe('xa')
      expect(buffer.trashed).toBe(false)
    })
  })

  describe('when reading fails on the way (IDE-149)', () => {
    it('keeps typed text savable, as the file itself did not refuse anything', async () => {
      box.put('a', 'base')
      const buffer = await open('a')
      type(buffer, 'mine ', 0)

      vi.mocked(bridge.read).mockRejectedValueOnce(new Error('the page lost the main process'))
      await notice(buffer)

      expect(buffer.disk).toBeNull()
      expect(await store().save(id(), box.path('a'))).toBe(true)
      expect(box.read('a').toString()).toBe('mine base')
    })

    it('reads again soon, and then shows what the file holds', async () => {
      box.put('a', 'base')
      const buffer = await open('a')

      vi.mocked(bridge.read).mockRejectedValueOnce(new Error('blip'))
      box.put('a', 'changed outside')
      await notice(buffer)
      expect(textOf(buffer), 'nothing known yet').toBe('base')

      await vi.waitFor(() => expect(textOf(buffer)).toBe('changed outside'), { timeout: 3000 })
      expect(buffer.disk).toBeNull()
    })

    it('says no access for a file that could never be read, once it has tried', async () => {
      box.put('a', 'base')
      vi.mocked(bridge.read).mockRejectedValue(new Error('down'))

      store().openFile(id(), box.path('a'))
      const buffer = store().ensureBuffer(id(), box.path('a'))
      if (!buffer) throw new Error('no buffer')
      expect(buffer.status, 'still trying').toBe('loading')
      await vi.waitFor(() => expect(buffer.status).toBe('refused'), { timeout: 8000 })

      expect(buffer).toMatchObject({ refusal: 'no-access' })
    }, 10_000)

    it('loads what the file holds after an undo to the text that was saved, if it changed meanwhile', async () => {
      box.put('a', 'base')
      const buffer = await open('a')
      type(buffer, 'x', 0)
      box.put('a', 'theirs')
      await notice(buffer)
      expect(buffer.disk).toMatchObject({ kind: 'changed' })

      history(undo, buffer)

      expect(buffer.dirty).toBe(false)
      await vi.waitFor(() => expect(buffer.disk).toBeNull())
      expect(textOf(buffer)).toBe('theirs')
    })
  })

  it('opens a file whose saved place is not a place in it (IDE-149)', async () => {
    box.put('a', 'one\ntwo')
    store().restoreTabs(
      id(),
      [{ path: box.path('a'), cursor: { line: -2, column: 0 }, scroll: { line: 0, offset: -5 } }],
      null,
    )

    const buffer = store().ensureBuffer(id(), box.path('a'))
    if (!buffer) throw new Error('no buffer')
    await vi.waitFor(() => expect(buffer.status).not.toBe('loading'))

    expect(buffer).toMatchObject({ status: 'ready', line: 1, column: 1 })
  })

  it('notices a deletion when saving, without creating the file', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'x', 0)
    renameSync(box.path('a'), box.path('renamed'))

    expect(await store().save(id(), box.path('a'))).toBe(false)

    expect(box.entries()).toEqual(['renamed'])
    expect(buffer.disk).toEqual({ kind: 'deleted' })
  })

  it('keeps the text when the file turns into something it cannot show', async () => {
    box.put('a', 'text')
    const buffer = await open('a')

    box.put('a', Buffer.from([0, 1, 2]))
    await notice(buffer)

    expect(buffer.disk).toMatchObject({ kind: 'unreadable', reason: 'binary' })
    expect(textOf(buffer)).toBe('text')
    expect(await store().save(id(), box.path('a'))).toBe(false)
    expect(box.read('a')).toEqual(Buffer.from([0, 1, 2]))
  })

  it('stays unsaved and says why when a save fails', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'x', 0)
    chmodSync(box.path('a'), 0o444)

    expect(await store().save(id(), box.path('a'))).toBe(false)
    expect(buffer).toMatchObject({ dirty: true, saveFailure: 'read-only', disk: null })

    vi.mocked(bridge.write).mockRejectedValueOnce(new Error('no answer'))
    expect(await store().save(id(), box.path('a'))).toBe(false)
    expect(buffer).toMatchObject({ dirty: true, saveFailure: 'unknown' })

    chmodSync(box.path('a'), 0o644)
    expect(await store().save(id(), box.path('a'))).toBe(true)
    expect(buffer.saveFailure).toBeNull()
  })

  it('closes a saved file without asking and stops watching it', async () => {
    box.put('a', '1')
    box.put('b', '2')
    await open('a')
    await open('b')
    store().openFile(id(), box.path('a'))

    expect(await store().closeFile(id(), box.path('a'))).toBe(true)

    expect(store().prompt).toBeNull()
    expect(store().stateOf(id())).toEqual({
      openPaths: [box.path('b')],
      activePath: box.path('b'),
    })
    expect(watched).toEqual([{ projectId: id(), path: box.path('b') }])
  })

  it('asks before closing unsaved text: cancel keeps, discard drops, save writes', async () => {
    box.put('a', 'base')
    let buffer = await open('a')
    type(buffer, 'x', 0)

    let closing = store().closeFile(id(), box.path('a'))
    await vi.waitFor(() =>
      expect(store().prompt).toMatchObject({ files: ['a'], canSave: true }),
    )
    store().answer('cancel')
    expect(await closing).toBe(false)
    expect(store().stateOf(id())?.openPaths).toHaveLength(1)

    closing = store().closeFile(id(), box.path('a'))
    await answerWith('discard')
    expect(await closing).toBe(true)
    expect(box.read('a').toString()).toBe('base')
    expect(store().stateOf(id())?.openPaths).toEqual([])

    buffer = await open('a')
    type(buffer, 'y', 0)
    closing = store().closeFile(id(), box.path('a'))
    await answerWith('save')
    expect(await closing).toBe(true)
    expect(box.read('a').toString()).toBe('ybase')
  })

  it('keeps the tab if the save that was chosen does not work', async () => {
    box.put('a', 'base')
    const buffer = await open('a')
    type(buffer, 'mine ', 0)
    box.put('a', 'theirs')

    const closing = store().closeFile(id(), box.path('a'))
    await answerWith('save')

    expect(await closing).toBe(false)
    expect(store().stateOf(id())?.openPaths).toHaveLength(1)
    expect(box.read('a').toString()).toBe('theirs')
  })

  it('offers no plain save for a file with something to decide', async () => {
    box.put('a', 'only copy')
    const buffer = await open('a')
    type(buffer, 'x', 0)
    rmSync(box.path('a'))
    await notice(buffer)

    const closing = store().closeFile(id(), box.path('a'))
    await vi.waitFor(() =>
      expect(store().prompt).toMatchObject({ title: '„a“ trotzdem schließen?', canSave: false }),
    )
    store().answer('cancel')

    expect(await closing).toBe(false)
  })

  it('leaves ⌘W to a tab elsewhere that has the focus, for example a terminal', async () => {
    box.put('a', '1')
    await open('a')
    const focused = new EventTarget()
    focused.addEventListener('endurance:close-tab', (event) => event.preventDefault())
    vi.stubGlobal('document', { querySelector: () => null, activeElement: focused })

    closeTabRequest()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(store().stateOf(id())?.openPaths).toEqual([box.path('a')])
  })

  it('closes the active tab on ⌘W, but not while it is asking', async () => {
    box.put('a', '1')
    box.put('b', '2')
    await open('a')
    const b = await open('b')
    type(b, 'x', 0)

    closeTabRequest()
    await vi.waitFor(() => expect(store().prompt).not.toBeNull())
    closeTabRequest()
    store().answer('discard')
    await vi.waitFor(() => expect(store().stateOf(id())?.openPaths).toEqual([box.path('a')]))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store().stateOf(id())?.openPaths).toEqual([box.path('a')])

    closeTabRequest()
    await vi.waitFor(() => expect(store().stateOf(id())?.openPaths).toEqual([]))
  })

  // IDE-197: the second kind of tab used to take the place of the first.
  it('tells every kind of tab in front of the files about ⌘W, until it stops listening', () => {
    const first = vi.fn()
    const second = vi.fn()
    store().onCloseCovering(first)
    const stopSecond = store().onCloseCovering(second)

    closeTabRequest()
    expect(first).toHaveBeenCalledExactlyOnceWith(id())
    expect(second).toHaveBeenCalledExactlyOnceWith(id())

    stopSecond()
    closeTabRequest()
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(1)
  })

  // IDE-192: one question for a project, asked by the main process, with the unsaved files.
  it('asks the main process before the project closes, and names the unsaved files', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    box.put('c', 'c')
    type(await open('a'), '1', 0)
    type(await open('b'), '2', 0)
    await open('c')

    await expect(useProjectsStore().close(id())).resolves.toBe(false)

    expect(confirmClose).toHaveBeenCalledExactlyOnceWith(id(), ['a', 'b'])
    expect(store().prompt, 'no second question of the page').toBeNull()
    expect(useProjectsStore().projects).toHaveLength(1)
  })

  it('guards closing the project: cancel keeps, save writes all, discard writes none', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    const a = await open('a')
    const b = await open('b')
    type(a, '1', 0)
    type(b, '2', 0)

    confirmClose.mockResolvedValue('cancel')
    expect(await useProjectsStore().close(id())).toBe(false)
    expect(useProjectsStore().projects).toHaveLength(1)
    expect(box.read('a').toString()).toBe('a')

    confirmClose.mockResolvedValue('save')
    expect(await useProjectsStore().close(id())).toBe(true)
    expect([box.read('a').toString(), box.read('b').toString()]).toEqual(['1a', '2b'])
    expect(watched).toEqual([])

    useProjectsStore().show([box.project])
    const again = await open('a')
    type(again, 'x', 0)
    confirmClose.mockResolvedValue('close')
    expect(await useProjectsStore().close(id())).toBe(true)
    expect(box.read('a').toString()).toBe('1a')
  })

  it('keeps the project open if one of its files cannot be saved', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    type(await open('a'), '1', 0)
    type(await open('b'), '2', 0)
    box.put('b', 'theirs')
    confirmClose.mockResolvedValue('save')

    expect(await useProjectsStore().close(id())).toBe(false)

    expect(useProjectsStore().projects).toHaveLength(1)
    expect(box.read('b').toString()).toBe('theirs')
    // The file that is in the way is shown, so that the user sees why.
    expect(store().stateOf(id())?.activePath).toBe(box.path('b'))
  })

  // IDE-192: closing several tabs together asks once, and "Abbrechen" keeps all of them.
  it('asks once for several unsaved files before tabs close together', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    box.put('c', 'c')
    type(await open('a'), '1', 0)
    type(await open('b'), '2', 0)
    await open('c')
    const paths = [box.path('a'), box.path('b'), box.path('c')]

    const cancelled = store().confirmClosing(id(), paths)
    await vi.waitFor(() =>
      expect(store().prompt).toMatchObject({
        title: 'Änderungen an 2 Dateien speichern?',
        files: ['a', 'b'],
      }),
    )
    store().answer('cancel')
    expect(await cancelled).toBe(false)
    expect(store().stateOf(id())?.openPaths).toHaveLength(3)

    const discarded = store().confirmClosing(id(), paths)
    await answerWith('discard')
    expect(await discarded).toBe(true)
    // The tabs go without a question of their own.
    for (const path of paths) expect(await store().closeFile(id(), path)).toBe(true)
    expect(store().prompt).toBeNull()
    expect(store().stateOf(id())?.openPaths).toEqual([])
    expect(box.read('a').toString()).toBe('a')
  })

  it('asks again for a file that was typed in after "Verwerfen"', async () => {
    box.put('a', 'a')
    const buffer = await open('a')
    type(buffer, '1', 0)

    const agreed = store().confirmClosing(id(), [box.path('a')])
    await answerWith('discard')
    expect(await agreed).toBe(true)
    // The tab stayed, for example because one before it did, and the user goes on typing.
    type(buffer, '2', 0)

    const closed = store().closeFile(id(), box.path('a'))
    await vi.waitFor(() => expect(store().prompt).not.toBeNull())
    store().answer('cancel')
    expect(await closed).toBe(false)
  })

  it('brings the project to the front whose file could not be saved', async () => {
    box.put('a', 'a')
    type(await open('a'), '1', 0)
    box.put('a', 'theirs')
    useProjectsStore().show([cash])
    expect(useProjectsStore().activeId).toBe(cash.id)

    expect(await useClosingStore().saveAll(box.project)).toBe(false)
    expect(useProjectsStore().activeId).toBe(id())
  })

  it('saves them first on "Speichern", and keeps what could not be saved', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    type(await open('a'), '1', 0)
    type(await open('b'), '2', 0)
    box.put('b', 'theirs')

    const closing = store().confirmClosing(id(), [box.path('a'), box.path('b')])
    await answerWith('save')

    expect(await closing).toBe(false)
    expect(box.read('a').toString()).toBe('1a')
    expect(store().stateOf(id())?.activePath).toBe(box.path('b'))
  })

  it('does not ask when no file among them is unsaved', async () => {
    box.put('a', 'a')
    await open('a')

    expect(await store().confirmClosing(id(), [box.path('a')])).toBe(true)
    expect(store().prompt).toBeNull()
  })

  it('tells the main process which files are unsaved, whenever that changes', async () => {
    box.put('a', 'a')
    const buffer = await open('a')
    await vi.waitFor(() => expect(reported).toEqual([]))

    type(buffer, 'x', 0)
    await vi.waitFor(() => expect(reported).toEqual([{ projectId: id(), files: ['a'] }]))

    await store().save(id(), box.path('a'))
    await vi.waitFor(() => expect(reported).toEqual([]))
  })

  it('saves everything when the main process asks, and says whether it all worked', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    type(await open('a'), '1', 0)
    type(await open('b'), '2', 0)

    saveAllRequest(7)
    await vi.waitFor(() => expect(bridge.answerSaveAll).toHaveBeenCalledWith(7, true))
    expect([box.read('a').toString(), box.read('b').toString()]).toEqual(['1a', '2b'])

    type(await open('a'), '3', 0)
    box.put('a', 'theirs')
    saveAllRequest(8)
    await vi.waitFor(() => expect(bridge.answerSaveAll).toHaveBeenCalledWith(8, false))
  })

  it('keeps the page from being unloaded exactly while text is unsaved', async () => {
    box.put('a', 'a')
    const buffer = await open('a')
    expect(unloadBlocked(), 'all saved').toBe(false)

    type(buffer, 'x', 0)
    expect(unloadBlocked(), 'unsaved').toBe(true)

    await store().save(id(), box.path('a'))
    expect(unloadBlocked(), 'saved again').toBe(false)

    rmSync(box.path('a'))
    await notice(buffer)
    expect(unloadBlocked(), 'deleted outside, nothing typed').toBe(false)

    type(buffer, 'x', 0)
    expect(unloadBlocked(), 'deleted outside, typed into').toBe(true)
  })

  it('tells the main process which project is in front, and none while the window is hidden (IDE-181)', async () => {
    const second = await box.registry.open(box.outside)
    useProjectsStore().show([box.project, second])
    useProjectsStore().activate(box.project.id)
    await nextTick()
    expect(bridge.focus).toHaveBeenLastCalledWith(box.project.id)

    useProjectsStore().activate(second.id)
    await nextTick()
    expect(bridge.focus).toHaveBeenLastCalledWith(second.id)

    page.hidden = true
    visibility()
    expect(bridge.focus).toHaveBeenLastCalledWith(null)

    page.hidden = false
    visibility()
    expect(bridge.focus).toHaveBeenLastCalledWith(second.id)
  })

  describe('shown at a place, for quick open and the search', () => {
    const selected = (buffer: FileBuffer): string => {
      const { from, to } = documentIn(buffer).selection.main
      return documentIn(buffer).sliceDoc(from, to)
    }
    const at = (line: number, column: number, length: number) => ({ line, column, length })
    const bufferAt = (name: string): FileBuffer => {
      const found = store().bufferOf(id(), box.path(name))
      if (!found) throw new Error(`no buffer for ${name}`)
      return found
    }

    it('opens the tab and asks for the cursor to go into the editor', () => {
      box.put('a', 'a')
      const before = store().focusRequestsOf(id())

      store().showFile(id(), box.path('a'))

      expect(store().stateOf(id())?.activePath).toBe(box.path('a'))
      expect(store().focusRequestsOf(id())).toBe(before + 1)
    })

    it('selects the match once the file is there, with the cursor at its start', async () => {
      box.put('a', 'first\r\ngrün 👋 needle here\r\n')

      store().showFile(id(), box.path('a'), at(2, 9, 6))

      await vi.waitFor(() => expect(store().bufferOf(id(), box.path('a'))?.line).toBe(2))
      const buffer = bufferAt('a')
      expect(selected(buffer)).toBe('needle')
      expect(buffer).toMatchObject({ line: 2, column: 9, dirty: false })
    })

    it('reads the file again first, so that the place fits what is on disk now', async () => {
      box.put('a', 'needle\n')
      const buffer = await open('a')
      box.put('a', 'new\nlines\n  needle\n')

      store().showFile(id(), box.path('a'), at(3, 3, 6))

      await vi.waitFor(() => expect(buffer.line).toBe(3))
      expect(selected(buffer)).toBe('needle')
    })

    it('stays within the text if the place is not there any more', async () => {
      box.put('a', 'one\ntwo')
      const buffer = await open('a')
      type(buffer, 'x', 0)

      store().showFile(id(), box.path('a'), at(9, 50, 6))

      await vi.waitFor(() => expect(buffer).toMatchObject({ line: 2, column: 4 }))
      expect(selected(buffer)).toBe('')
      expect(textOf(buffer), 'unsaved text stays').toBe('xone\ntwo')
    })

    it('goes to the place asked for last', async () => {
      box.put('a', 'a\nb\nc\n')

      store().showFile(id(), box.path('a'), at(2, 1, 1))
      store().showFile(id(), box.path('a'), at(3, 1, 1))

      await vi.waitFor(() => expect(store().bufferOf(id(), box.path('a'))?.line).toBe(3))
      expect(selected(bufferAt('a'))).toBe('c')
    })

    it('does nothing for a project that is not open', () => {
      store().showFile('unknown', '/p/a', at(1, 1, 1))

      expect(store().stateOf('unknown')).toBeUndefined()
      expect(store().focusRequestsOf('unknown')).toBe(0)
    })
  })

  it('leaves the tabs alone on ⌘W while a dialog covers the workbench', async () => {
    box.put('a', '1')
    await open('a')
    let covered = true
    vi.stubGlobal('document', {
      querySelector: (selector: string) => (covered && selector === 'dialog:modal' ? {} : null),
    })

    closeTabRequest()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store().stateOf(id())?.openPaths).toEqual([box.path('a')])

    covered = false
    closeTabRequest()
    await vi.waitFor(() => expect(store().stateOf(id())?.openPaths).toEqual([]))
  })

  describe('renamed in the tree', () => {
    /** What the file tree does: a real rename, with the editor following along. */
    const rename = (
      from: string,
      name: string,
      act: () => Promise<FileResult> = () => renameEntry(box.registry, id(), box.path(from), name),
    ) => {
      const to = join(dirname(box.path(from)), name)
      return store().followRename(id(), box.path(from), to, act)
    }
    const tabs = (): string[] =>
      (store().stateOf(id())?.openPaths ?? []).map((path) =>
        path.slice(box.path('').length + 1).replaceAll('\\', '/'),
      )
    const buffered = (name: string): FileBuffer => {
      const found = store().bufferOf(id(), box.path(name))
      if (!found) throw new Error(`no buffer for ${name}`)
      return found
    }
    const watchedNames = (): string[] =>
      watched.map(({ path }) => path.slice(box.path('').length + 1).replaceAll('\\', '/'))
    const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

    it('shows a picture as text once it is renamed to a text file (IDE-149)', async () => {
      box.put('a.png', 'not really a picture')
      vi.mocked(bridge.readImage).mockResolvedValue({
        kind: 'image',
        version: 'v1',
        bytes: 20,
        url: 'data:image/png;base64,AAAA',
      })
      const buffer = await open('a.png')
      expect(buffer).toMatchObject({ status: 'image' })

      expect(await rename('a.png', 'a.txt')).toEqual({ ok: true })

      await vi.waitFor(() => expect(buffer.status).toBe('ready'))
      expect(buffer.image).toBeNull()
      expect(textOf(buffer)).toBe('not really a picture')
    })

    it('moves the tab with unsaved text, cursor and history, and saves to the new path', async () => {
      box.put('a', 'base')
      const buffer = await open('a')
      placeCursor(buffer, 4)
      type(buffer, '!\nmore', 4)

      expect(await rename('a', 'b')).toEqual({ ok: true })

      expect(tabs()).toEqual(['b'])
      expect(store().stateOf(id())?.activePath).toBe(box.path('b'))
      expect(buffered('b'), 'the same buffer, which a view may be showing').toBe(buffer)
      expect(buffer).toMatchObject({ path: box.path('b'), dirty: true, line: 2, column: 5 })
      expect(store().bufferOf(id(), box.path('a'))).toBeUndefined()
      expect(watchedNames()).toEqual(['b'])
      await notice(buffer)
      expect(buffer.disk, 'not taken for deleted').toBeNull()

      expect(await store().save(id(), box.path('b'))).toBe(true)
      expect(box.entries()).toEqual(['b'])
      expect(box.read('b').toString()).toBe('base!\nmore')
      history(undo, buffer)
      expect(textOf(buffer)).toBe('base')
    })

    it('moves all tabs below a renamed folder, also those never shown', async () => {
      box.put('src/a', 'a')
      box.put('src/deep/b', 'b')
      box.put('src-old/c', 'c')
      type(await open('src/a'), '1', 0)
      await open('src-old/c')
      store().openFile(id(), box.path('src/deep/b'))

      await rename('src', 'lib')

      expect(tabs()).toEqual(['lib/a', 'src-old/c', 'lib/deep/b'])
      expect(store().stateOf(id())?.activePath).toBe(box.path('lib/deep/b'))
      expect(watchedNames().sort()).toEqual(['lib/a', 'src-old/c'])
      expect(textOf(await open('lib/deep/b'))).toBe('b')
      await store().save(id(), box.path('lib/a'))
      expect(box.read('lib/a').toString()).toBe('1a')
      expect(box.entries()).toEqual(['lib', 'src-old'])
    })

    it('shows the file under its new name and in the language of the new ending', async () => {
      box.put('a.txt', 'let x')
      const buffer = await open('a.txt')
      const label = (): string[] =>
        documentIn(buffer)
          .facet(EditorView.contentAttributes)
          .map((attributes) => (typeof attributes === 'function' ? '' : attributes['aria-label']))
          .filter((value): value is string => !!value)
      const hasSyntax = (): boolean => documentIn(buffer).facet(language) !== null
      expect(hasSyntax()).toBe(false)
      type(buffer, ' = 1', 5)

      await rename('a.txt', 'b.ts')

      expect(label()).toEqual(['b.ts'])
      // The pack of the language loads on demand (IDE-186).
      await vi.waitFor(() => expect(hasSyntax()).toBe(true))
      history(undo, buffer)
      expect(textOf(buffer), 'the history went along').toBe('let x')
    })

    it('keeps what is to be decided about a file', async () => {
      box.put('a', 'base')
      const buffer = await open('a')
      type(buffer, 'mine ', 0)
      box.put('a', 'theirs')
      await notice(buffer)

      await rename('a', 'b')
      await notice(buffer)

      expect(buffer.disk?.kind).toBe('changed')
      expect(await store().save(id(), box.path('b'))).toBe(false)
      expect(box.read('b').toString()).toBe('theirs')
      await store().keepMine(id(), box.path('b'))
      expect(box.read('b').toString()).toBe('mine base')
      expect(box.entries()).toEqual(['b'])
    })

    it('renames after a save that is under way, and saves asked for meanwhile follow', async () => {
      box.put('a', 'a')
      const buffer = await open('a')
      type(buffer, '1', 1)
      let release = (): void => {}
      vi.mocked(bridge.write).mockImplementationOnce(async (projectId, path, content, expected) => {
        await new Promise<void>((resolve) => (release = resolve))
        return writeProjectFile(box.registry, projectId, path, content, expected)
      })
      const first = store().save(id(), box.path('a'))
      await pause()
      let finishRename = (): void => {}
      const act = vi.fn(async () => {
        const result = await renameEntry(box.registry, id(), box.path('a'), 'b')
        await new Promise<void>((resolve) => (finishRename = resolve))
        return result
      })

      const renaming = rename('a', 'b', act)
      await pause()
      expect(act, 'waits for the write').not.toHaveBeenCalled()
      release()
      expect(await first).toBe(true)
      await vi.waitFor(() => expect(box.entries()).toEqual(['b']))

      // Renamed on disk, but the editor has not heard of it yet.
      type(buffer, '2', 2)
      const second = store().save(id(), box.path('a'))
      changed({ projectId: id(), path: box.path('a') })
      await pause()
      expect(buffer.disk, 'nothing is read or written meanwhile').toBeNull()
      expect(box.entries()).toEqual(['b'])
      finishRename()
      await renaming

      expect(await second).toBe(true)
      await pause()
      expect(box.entries(), 'no file at the old path again').toEqual(['b'])
      expect(box.read('b').toString()).toBe('a12')
      expect(buffer).toMatchObject({ dirty: false, disk: null })
    })

    it('gives a file that is opened under its old name meanwhile its content', async () => {
      box.put('a', 'content')
      let opened: FileBuffer | undefined
      await rename('a', 'b', async () => {
        const result = await renameEntry(box.registry, id(), box.path('a'), 'b')
        store().openFile(id(), box.path('a'))
        opened = store().ensureBuffer(id(), box.path('a'))
        await pause()
        return result
      })

      expect(tabs()).toEqual(['b'])
      await vi.waitFor(() => expect(opened?.status).toBe('ready'))
      expect(textOf(buffered('b'))).toBe('content')
    })

    it('leaves the tabs where they are if the rename does not happen', async () => {
      box.put('a', 'a')
      box.put('b', 'b')
      const buffer = await open('a')

      expect(await rename('a', 'b')).toEqual({ ok: false, reason: 'exists' })
      await expect(
        rename('a', 'c', () => Promise.reject(new Error('no answer'))),
      ).rejects.toThrow('no answer')

      expect(tabs()).toEqual(['a'])
      type(buffer, '1', 0)
      expect(await store().save(id(), box.path('a')), 'the file is free again').toBe(true)
    })

    it('takes over the tab of a file that is gone and holds nothing', async () => {
      box.put('a', 'a')
      store().openFile(id(), box.path('b'))
      await open('a')

      await rename('a', 'b')

      expect(tabs()).toEqual(['b'])
      expect(textOf(buffered('b'))).toBe('a')
    })

    it('does not rename onto a tab with text that is nowhere else', async () => {
      box.put('a', 'a')
      box.put('src/b', 'only copy')
      await open('a')
      const gone = await open('src/b')
      type(gone, 'typed ', 0)
      rmSync(box.path('src'), { recursive: true })
      await notice(gone)
      const act = vi.fn(async (): Promise<FileResult> => ({ ok: true }))

      expect(await rename('a', 'src', act)).toEqual({
        ok: false,
        reason: 'tab-in-the-way',
        path: box.path('src/b'),
      })

      expect(act).not.toHaveBeenCalled()
      expect(tabs()).toEqual(['a', 'src/b'])
      expect(textOf(gone)).toBe('typed only copy')
    })

    it('looks at the disk first: a deletion that nobody has noticed counts', async () => {
      box.put('a', 'a')
      box.put('b', 'only copy')
      await open('a')
      const gone = await open('b')
      type(gone, 'typed ', 0)
      rmSync(box.path('b'))

      expect(await rename('a', 'b')).toMatchObject({ ok: false, reason: 'tab-in-the-way' })

      expect(textOf(gone)).toBe('typed only copy')
      expect(box.entries()).toEqual(['a'])
    })

    it('keeps both tabs if the one in the way is typed into while the rename runs', async () => {
      box.put('a', 'a')
      box.put('b', 'b')
      const moving = await open('a')
      const other = await open('b')

      const result = await rename('a', 'b', async () => {
        // Deleted outside right now, which frees the name for the rename.
        rmSync(box.path('b'))
        type(other, 'typed', 0)
        return renameEntry(box.registry, id(), box.path('a'), 'b')
      })

      expect(result).toEqual({ ok: true })
      expect(tabs()).toEqual(['a', 'b'])
      expect(textOf(other)).toBe('typedb')
      expect(textOf(moving)).toBe('a')
      await notice(moving)
      expect(moving.disk, 'as for a rename from outside').toEqual({ kind: 'deleted' })
    })

    it('saves to the new path when a tab that is asking was renamed', async () => {
      box.put('a', 'base')
      type(await open('a'), 'x', 0)
      const closing = store().closeFile(id(), box.path('a'))
      await vi.waitFor(() => expect(store().prompt).not.toBeNull())

      await rename('a', 'b')
      store().answer('save')

      expect(await closing).toBe(true)
      expect(box.entries()).toEqual(['b'])
      expect(box.read('b').toString()).toBe('xbase')
      expect(tabs()).toEqual([])
    })

    it('closes a tab whose rename is under way at its new path, asking first', async () => {
      box.put('a', 'base')
      type(await open('a'), 'x', 0)
      let closing: Promise<boolean> | undefined
      await rename('a', 'b', async () => {
        const result = await renameEntry(box.registry, id(), box.path('a'), 'b')
        closing = store().closeFile(id(), box.path('a'))
        await pause()
        return result
      })

      await answerWith('discard')

      expect(await closing).toBe(true)
      expect(tabs()).toEqual([])
    })
  })

  it('lists the files whose text is nowhere else, after a save that runs has settled', async () => {
    box.put('a', 'a')
    box.put('b', 'b')
    box.put('c', 'c')
    const first = await open('a')
    const second = await open('b')
    await open('c')
    expect(await store().unsavedFiles(id())).toEqual([])

    type(first, 'x', 0)
    expect(await store().unsavedFiles(id())).toEqual([box.path('a')])

    // A file that is deleted outside holds text that nothing else has either, once typed into.
    type(second, 'y', 0)
    rmSync(box.path('b'))
    await notice(second)
    expect(await store().unsavedFiles(id())).toEqual([box.path('a'), box.path('b')])

    void store().save(id(), box.path('a'))
    expect(await store().unsavedFiles(id())).toEqual([box.path('b')])
    expect(await store().unsavedFiles('nobody')).toEqual([])
  })
})
