// What the domains do with Windows paths (IDE-117). The helper itself: shared-paths.test.ts.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntry, renameEntry } from '../../src/main/files/operations'
import { createProjectWatcher, treeName, type WatchTree } from '../../src/main/files/watcher'
import { projectPath, repositoryPath, type Repository } from '../../src/main/git/repository'
import { createRepositoryWatcher } from '../../src/main/git/watcher'
import { displayPathOf, parseWorktreeList } from '../../src/main/git/worktrees'
import { canonicalUri, DocumentMirror } from '../../src/main/language/documents'
import type { ProjectRegistry } from '../../src/main/projects/registry'
import { searchPath } from '../../src/main/search/queries'
import { cloneAddressProblem, folderNameProblem } from '../../src/main/start/checks'
import { emptyState, type SavedState } from '../../src/main/state/file'
import { createSessionStore } from '../../src/main/state/session'
import { processName } from '../../src/main/usage/names'
import { folderNameFor } from '../../src/renderer/src/components/start/folder-name'
import { fileUri } from '../../src/renderer/src/editor/language'
import { planRename } from '../../src/renderer/src/editor/lsp/rename-plan'
import { buildChangeTree } from '../../src/renderer/src/git/change-tree'
import { belowRoot, folderOf, nameOf } from '../../src/renderer/src/git/change-text'
import { isIgnoredPath } from '../../src/renderer/src/git/ignored'
import { sessionIndicator, worktreeRows } from '../../src/renderer/src/git/worktree-list'
import { pathOfUri, relativePath as problemPath } from '../../src/renderer/src/problems/problems'
import { findHtmlPaths } from '../../src/renderer/src/terminal/html-links'
import { isHtmlPath } from '../../src/shared/files'
import { ownSizes } from '../../src/shared/git-worktree-sizes'
import type { Worktree } from '../../src/shared/git-worktrees'
import { resolve as writeOut } from '../../src/shared/i18n'
import { imageTypeOf } from '../../src/shared/images'
import type { Project } from '../../src/shared/projects'

const root = 'C:\\Users\\x\\project'

describe('names by their ending', () => {
  it('judges a page, an image and a language by the file name alone', () => {
    expect([isHtmlPath(`${root}\\a.html`), isHtmlPath(`${root}\\.html`)]).toEqual([true, false])
    expect([imageTypeOf(`${root}\\a.png`)?.label, imageTypeOf(`${root}\\.png`)]).toEqual([
      'PNG',
      null,
    ])
  })

  it('names a process by its program', () => {
    expect(processName('C:\\tools\\rg.exe needle', false)).toBe('rg')
  })
})

describe('git paths and file system paths', () => {
  const repository = { uiRoot: root, prefix: 'sub/' } as Repository

  it('gives git "/" and the UI the spelling of the system', () => {
    expect(repositoryPath(repository, `${root}\\src\\a.ts`)).toBe('sub/src/a.ts')
    expect(projectPath(repository, 'sub/src/a.ts')).toBe(`${root}\\src\\a.ts`)
  })

  it('takes the folders of "git worktree list" into the spelling of the system', () => {
    const [main] = parseWorktreeList('worktree c:/Users/x/project\0HEAD abc\0\0')

    expect(main?.folder).toBe(root)
  })

  it('shows a worktree folder below the project, below home, or as it is', () => {
    const home = 'C:\\Users\\x'
    expect([
      displayPathOf(`${root}\\.claude\\worktrees\\a`, root, home),
      displayPathOf('c:\\users\\x\\Other', root, home),
      displayPathOf('D:\\fix', root, home),
    ]).toEqual(['.claude/worktrees/a', '~\\Other', 'D:\\fix'])
  })

  it('reports a ref that changed below the git folder', () => {
    vi.useFakeTimers()
    const emit = new Map<string, (filename: string | null) => void>()
    const watchTree: WatchTree = (folder, onEvent) => {
      emit.set(folder, onEvent)
      return { close: () => {} }
    }
    const onChange = vi.fn()
    createRepositoryWatcher(
      { projectRoot: root, git: { gitDir: `${root}\\.git`, commonDir: `${root}\\.git` } },
      onChange,
      () => {},
      watchTree,
    )

    emit.get(root)?.('.git/refs/heads/main')
    vi.advanceTimersByTime(5000)

    expect(emit.size).toBe(1)
    expect(onChange).toHaveBeenCalledWith({ refs: true })
    vi.useRealTimers()
  })
})

describe('the file watcher', () => {
  afterEach(() => vi.useRealTimers())

  it('passes names on with "/", also where the system says "\\"', () => {
    expect(treeName('src\\a.ts', 'win32')).toBe('src/a.ts')
    expect(treeName('src/a\\b.ts', 'linux')).toBe('src/a\\b.ts')
    expect(treeName(null, 'win32')).toBeNull()
  })

  it('reports the shown folder that a change is in', () => {
    vi.useFakeTimers()
    let emit: (filename: string | null) => void = () => {}
    const onChange = vi.fn()
    const watcher = createProjectWatcher(
      root,
      onChange,
      () => {},
      (_folder, onEvent) => {
        emit = onEvent
        return { close: () => {} }
      },
    )
    watcher.add(`${root}\\src`, `${root}\\src`)

    emit('src/a.ts')
    vi.advanceTimersByTime(1000)

    expect(onChange).toHaveBeenCalledWith([`${root}\\src`])
  })
})

describe('the file tree and the start screen', () => {
  // A folder that is not there: nothing can be written, even if a name is let through.
  const nowhere = {
    resolveEntry: async () => join(tmpdir(), 'endurance-no-such-folder', 'never'),
  } as unknown as ProjectRegistry

  it('takes no name that Windows would read as a path, a stream or another name', async () => {
    const names = ['..\\x', 'a:b', 'a*b', 'a.', 'a ']
    const results = await Promise.all(
      names.map((name) => createEntry(nowhere, 'id', root, name, 'file')),
    )

    expect(results).toEqual(names.map(() => ({ ok: false, reason: 'invalid-name' })))
    await expect(renameEntry(nowhere, 'id', `${root}\\a`, 'b\\c')).resolves.toEqual({
      ok: false,
      reason: 'invalid-name',
    })
  })

  it('takes such a name for no project folder either', () => {
    expect(['a\\b', 'C:x', '.git.'].map((name) => folderNameProblem(name, 'win32') !== null)).toEqual(
      [true, true, true],
    )
    expect(folderNameProblem('a\\b', 'darwin')).toBeNull()
  })

  it('takes a device name, a stream and a control character for no name on Windows (IDE-139)', () => {
    const odd = ['CON', 'nul', 'Com1', 'lpt9.txt', 'aux.tar.gz', 'a:stream', 'a\tb', 'a\nb']
    expect(odd.map((name) => folderNameProblem(name, 'win32') !== null)).toEqual(odd.map(() => true))
    expect(['console', 'com10', 'null.txt', 'a-con', 'con-x'].map((name) => folderNameProblem(name, 'win32'))).toEqual(
      [null, null, null, null, null],
    )
    expect(folderNameProblem('nul', 'darwin')).toBeNull()
  })

  it('takes the short name of .git for ".git" on Windows (IDE-139)', () => {
    expect(['GIT~1', 'git~2'].map((name) => folderNameProblem(name, 'win32') !== null)).toEqual([true, true])
    expect(folderNameProblem('GIT~1', 'darwin')).toBeNull()
  })

  it('clones from a folder of a drive or a share on Windows', () => {
    expect(
      ['C:\\repos\\a', 'c:/repos/a', '\\\\server\\share\\a'].map((address) =>
        cloneAddressProblem(address, 'win32'),
      ),
    ).toEqual([null, null, null])
    const problem = cloneAddressProblem('repos\\a', 'win32')
    expect(problem === null ? null : writeOut('de', problem)).toContain('C:\\')
  })

  it('suggests the last part of a Windows path as the folder to clone into', () => {
    expect(['C:\\repos\\tool.git', 'C:\\repos\\tool\\.git\\'].map(folderNameFor)).toEqual([
      'tool',
      'tool',
    ])
  })

  it('saves the tabs of a project relative to it, with "/"', async () => {
    const project: Project = { id: 'p', root, name: 'project' }
    const registry = {
      list: () => [project],
      onDidOpen: () => () => {},
      onDidClose: () => () => {},
    } as unknown as ProjectRegistry
    let written: SavedState | undefined
    const session = createSessionStore(
      { initial: emptyState(), notice: null, write: (state) => void (written = state) },
      registry,
    )
    await session.load()

    session.report({
      activeProjectId: 'p',
      projects: [
        {
          projectId: 'p',
          files: [{ path: `${root}\\src\\a.ts`, cursor: null, scroll: null }],
          activeFile: `${root}\\src\\a.ts`,
        },
      ],
      panes: null,
    })
    session.flush()

    expect(written?.projects[0]?.files.map((file) => file.path)).toEqual(['src/a.ts'])
    expect(written?.projects[0]?.activeFile).toBe('src/a.ts')
  })
})

describe('search', () => {
  it('gives the files of ripgrep with "/"', () => {
    expect([searchPath(root, '.\\src\\a.ts'), searchPath(root, 'src\\a.ts')]).toEqual([
      'src/a.ts',
      'src/a.ts',
    ])
    expect(searchPath('/p', './a\\b.ts')).toBe('a\\b.ts')
    // The project is the path argument: ripgrep prints it in front (IDE-134).
    expect(searchPath(root, `${root}\\src\\a.ts`)).toBe('src/a.ts')
    expect(searchPath('/p', '/p/src/a.ts')).toBe('src/a.ts')
  })
})

describe('language servers', () => {
  const asServer = 'file:///c%3A/Users/x/project/a%20b.ts'
  const asUi = 'file:///C:/Users/x/project/a%20b.ts'

  it('give the project and its files a URI with the drive', () => {
    expect(fileUri(`${root}\\a b.ts`)).toBe(asUi)
  })

  it('see one file in both spellings of its URI', () => {
    expect(canonicalUri(asServer)).toBe(asUi)
    const documents = new DocumentMirror()
    documents.didOpen(asUi, '')

    expect(documents.isOpen(asServer.replace('project', 'Project'))).toBe(true)
    expect(documents.uiUri(asServer)).toBe(asUi)
  })

  it('give problems a path spelled like the project', () => {
    expect(pathOfUri(asServer)).toBe(`${root}\\a b.ts`)
    expect(problemPath(root, `${root}\\src\\a.ts`)).toBe('src/a.ts')
  })

  it('may rename in files of the project, however they spell the drive and the case', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
    const uri = 'file:///c%3A/users/x/project/a.ts'

    expect(planRename({ changes: { [uri]: [{ range, newText: 'b' }] } }, root)).toMatchObject({
      ok: true,
      files: [{ path: `${root}\\a.ts` }],
    })
  })
})

describe('the lists of changes and copies', () => {
  const path = `${root}\\src\\git\\log.ts`

  it('writes a changed file as name and folder below the project', () => {
    expect([belowRoot(root, path), nameOf(path), folderOf(root, path)]).toEqual([
      'src/git/log.ts',
      'log.ts',
      'src/git',
    ])
  })

  it('builds the tree of folders', () => {
    const tree = buildChangeTree(root, [
      { path, originalPath: null, kind: 'modified', repository: null },
    ])

    expect(tree).toMatchObject([{ kind: 'folder', name: 'src/git', key: 'src/git' }])
  })

  it('knows that a file below an ignored folder is ignored', () => {
    expect(isIgnoredPath(new Set([`${root}\\dist`]), `${root}\\dist\\a\\b.js`)).toBe(true)
  })

  const worktree = (folder: string): Worktree => ({
    folder,
    displayPath: folder,
    name: 'a',
    branch: null,
    commit: null,
    isMain: false,
    here: false,
    locked: false,
    missing: false,
    copy: null,
  })

  it('takes copies of Claude Code together', () => {
    const parent = `${root}\\.claude\\worktrees`
    const rows = worktreeRows(
      ['a', 'b', 'c'].map((name) => worktree(`${parent}\\${name}`)),
      new Set(),
    )

    expect(rows).toMatchObject([
      { kind: 'group', id: parent, label: '3 Kopien von Claude Code', where: `${parent}\\…` },
    ])
  })

  it('finds the session of a copy, whatever case git spells its folder in', () => {
    const activity = { phase: 'working' as const, waitingReason: null, errorType: null }
    const tab = { id: 's', status: 'running' as const, activity }

    expect(sessionIndicator('C:\\Fix', [tab], { s: { folder: 'c:\\fix' } })).toBe('working')
  })

  it('takes the size of a copy inside another one away from it', () => {
    expect(ownSizes([root, `${root}\\copy`], { [root]: 10, [`${root}\\copy`]: 4 })).toEqual({
      [root]: 6,
      [`${root}\\copy`]: 4,
    })
  })
})

describe('paths in terminal output', () => {
  beforeEach(() => vi.useRealTimers())

  it('links absolute Windows paths to pages on Windows', () => {
    const text = 'see C:\\tmp\\a.html and c:/tmp/b.htm, not src\\c.html'

    expect(findHtmlPaths(text, 'win32').map((match) => match.path)).toEqual([
      'C:\\tmp\\a.html',
      'c:/tmp/b.htm',
    ])
    expect(findHtmlPaths(text, 'darwin')).toEqual([])
  })

  it('makes no link of a share or a device path, which would open a connection (IDE-139)', () => {
    const text =
      '\\\\host\\share\\a.html //host/share/b.html \\\\?\\UNC\\host\\s\\c.html \\\\.\\pipe\\d.html (C:\\ok\\e.html)'

    expect(findHtmlPaths(text, 'win32').map((match) => match.path)).toEqual(['C:\\ok\\e.html'])
  })

  it('makes no link of a path under /net/, which a Mac mounts from another host', () => {
    expect(findHtmlPaths('see /net/host/a.html and /tmp/b.html', 'darwin').map((match) => match.path)).toEqual([
      '/tmp/b.html',
    ])
  })
})
