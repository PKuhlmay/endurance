import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useFilesStore } from '../../src/renderer/src/stores/files'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useGitIgnoreStore } from '../../src/renderer/src/stores/git-ignore'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitNestedUntracked, GitStatus } from '../../src/shared/git'
import type { GitIgnoreApi, GitIgnoreResult } from '../../src/shared/git-ignore'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const repository = (
  untracked: string[],
  ignored: string[] = [],
  nestedUntracked: GitNestedUntracked[] = [],
): GitStatus => ({
  kind: 'repository',
  head: { branch: 'main', commit: 'c1' },
  upstream: null,
  changes: [],
  total: 0,
  ignored,
  untracked,
  nestedUntracked,
})

let status: GitStatus
let bridge: { addToGitignore: Mock<GitIgnoreApi['addToGitignore']> }
let store: ReturnType<typeof useGitIgnoreStore>

async function answer(next: GitStatus): Promise<void> {
  status = next
  await useGitStore().refresh(app.id)
}

beforeEach(async () => {
  setActivePinia(createPinia())
  status = repository(['/p/app/secret.env', '/p/app/dist', '/p/app/src/new.ts'])
  bridge = {
    addToGitignore: vi.fn(async (): Promise<GitIgnoreResult> => ({ ok: true, added: true })),
  }
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: {
      git: {
        addToGitignore: (projectId: string, path: string) =>
          bridge.addToGitignore(projectId, path),
        status: vi.fn(async () => status),
        onChanged: () => () => {},
      },
      editor: { watch: async () => {}, read: vi.fn(), write: vi.fn(), onChanged: () => () => {} },
      // The file tree takes what the tree asked for (IDE-195).
      files: { onChanged: () => () => {}, release: async () => {}, list: vi.fn() },
      projects: { close: async () => {} },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
  vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue([])
  store = useGitIgnoreStore()
  await useGitStore().refresh(app.id)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const error = (): string | null | undefined => useGitStore().stateOf(app.id)?.error

describe('which paths can be added', () => {
  it('takes untracked files, untracked folders and everything below them', () => {
    expect(store.canIgnore(app.id, '/p/app/secret.env')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/dist')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/dist/sub/a.js')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/src/new.ts')).toBe(true)
  })

  it('does not take what git tracks, and not a folder above an untracked file', () => {
    expect(store.canIgnore(app.id, '/p/app/README.md')).toBe(false)
    expect(store.canIgnore(app.id, '/p/app/src')).toBe(false)
    expect(store.canIgnore(app.id, '/p/app')).toBe(false)
    expect(store.canIgnore(app.id, '/p/app/dist-old/a.js')).toBe(false)
    expect(store.canIgnore('id-unknown', '/p/app/secret.env')).toBe(false)
  })

  it('does not take what git ignores already', async () => {
    await answer(repository(['/p/app/dist'], ['/p/app/dist/debug.log']))
    expect(store.canIgnore(app.id, '/p/app/dist/a.js')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/dist/debug.log')).toBe(false)
  })

  it('asks the inner repository for a path below a nested repository or a submodule', async () => {
    await answer(
      repository(['/p/app/nested'], [], [
        { root: '/p/app/nested', untracked: ['/p/app/nested/new.txt', '/p/app/nested/cache'] },
        { root: '/p/app/sub', untracked: ['/p/app/sub/local.txt'] },
      ]),
    )
    // The folder of the inner repository belongs to the outer one.
    expect(store.canIgnore(app.id, '/p/app/nested')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/nested/new.txt')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/nested/cache/a.js')).toBe(true)
    // Tracked by the inner repository, although the outer one lists the whole folder.
    expect(store.canIgnore(app.id, '/p/app/nested/tracked.txt')).toBe(false)
    expect(store.canIgnore(app.id, '/p/app/sub/local.txt')).toBe(true)
    expect(store.canIgnore(app.id, '/p/app/sub/tracked.txt')).toBe(false)
    expect(store.canIgnore(app.id, '/p/app/sub')).toBe(false)
  })

  it('follows the status', async () => {
    await answer(repository([]))
    expect(store.canIgnore(app.id, '/p/app/secret.env')).toBe(false)
  })
})

describe('adding', () => {
  it('asks the main process, reads the status again and says nothing', async () => {
    await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(true)
    expect(bridge.addToGitignore).toHaveBeenCalledWith(app.id, '/p/app/secret.env')
    expect(error()).toBeNull()
  })

  it('does not write while the .gitignore of the project has unsaved text', async () => {
    vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/.gitignore'])
    await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(false)
    expect(bridge.addToGitignore).not.toHaveBeenCalled()
    expect(error()).toBe(
      'In der .gitignore stehen ungespeicherte Änderungen. „secret.env“ wurde nicht eingetragen. Speichere die Datei zuerst.',
    )
  })

  describe('in an inner repository', () => {
    beforeEach(async () => {
      await answer(
        repository(['/p/app/secret.env'], [], [
          { root: '/p/app/nested', untracked: ['/p/app/nested/new.txt'] },
        ]),
      )
    })

    it('does not write while the .gitignore of the inner repository has unsaved text', async () => {
      vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/nested/.gitignore'])
      await expect(store.add(app.id, '/p/app/nested/new.txt')).resolves.toBe(false)
      expect(bridge.addToGitignore).not.toHaveBeenCalled()
      expect(error()).toBe(
        'In der .gitignore stehen ungespeicherte Änderungen. „new.txt“ wurde nicht eingetragen. Speichere die Datei zuerst.',
      )
    })

    it('notices unsaved text in a .gitignore below a folder with an umlaut, in either Unicode form (IDE-151)', async () => {
      await answer(
        repository(['/p/app/secret.env'], [], [
          { root: '/p/app/Ärger', untracked: ['/p/app/Ärger/new.txt'] },
        ]),
      )
      // The editor knows the file under the name the disk gave it.
      vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue([
        '/p/app/Ärger/.gitignore'.normalize('NFD'),
      ])

      await expect(store.add(app.id, '/p/app/Ärger/new.txt')).resolves.toBe(false)
      expect(bridge.addToGitignore).not.toHaveBeenCalled()
    })

    it('writes while only the .gitignore of the project has unsaved text', async () => {
      vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/.gitignore'])
      await expect(store.add(app.id, '/p/app/nested/new.txt')).resolves.toBe(true)
    })

    it('does not look at the .gitignore of the inner repository for a path of the project', async () => {
      vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/nested/.gitignore'])
      await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(true)
    })
  })

  it('writes while other files have unsaved text', async () => {
    vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/src/a.ts'])
    await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(true)
  })

  it('says that the entry was there already, as a note and not as a failure (IDE-195)', async () => {
    bridge.addToGitignore.mockResolvedValue({ ok: true, added: false })
    await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(false)
    expect(error()).toBeNull()
    expect(useGitStore().stateOf(app.id)?.note).toBe('„secret.env“ steht schon in der .gitignore.')
  })

  it('says it where the tree is when the tree asked, failure or note', async () => {
    const say = vi.spyOn(useFilesStore(), 'say').mockImplementation(() => {})
    bridge.addToGitignore.mockResolvedValue({ ok: true, added: false })
    await store.add(app.id, '/p/app/secret.env', 'tree')
    expect(say).toHaveBeenLastCalledWith(
      app.id,
      '„secret.env“ steht schon in der .gitignore.',
      'tree',
      true,
    )

    bridge.addToGitignore.mockResolvedValue({ ok: false, reason: 'not-untracked', detail: null })
    await store.add(app.id, '/p/app/secret.env', 'tree')
    expect(say).toHaveBeenLastCalledWith(
      app.id,
      '„secret.env“ lässt sich nicht eintragen: Git verfolgt es oder ignoriert es schon.',
      'tree',
      false,
    )
    // Not in the list of changes, which is somewhere else.
    expect(error()).toBeNull()
  })

  it('says why the main process refused', async () => {
    bridge.addToGitignore.mockResolvedValue({ ok: false, reason: 'not-untracked', detail: null })
    await store.add(app.id, '/p/app/secret.env')
    expect(error()).toBe(
      '„secret.env“ lässt sich nicht eintragen: Git verfolgt es oder ignoriert es schon.',
    )

    bridge.addToGitignore.mockResolvedValue({ ok: false, reason: 'failed', detail: 'EACCES' })
    await store.add(app.id, '/p/app/secret.env')
    expect(error()).toBe('Die .gitignore konnte nicht geändert werden.\nEACCES')
  })

  it('clears the old notice first, and survives a failing bridge', async () => {
    bridge.addToGitignore.mockRejectedValue(new Error('gone'))
    await expect(store.add(app.id, '/p/app/secret.env')).resolves.toBe(false)
    expect(error()).toBe('Die .gitignore konnte nicht geändert werden.')
    bridge.addToGitignore.mockResolvedValue({ ok: true, added: true })
    await store.add(app.id, '/p/app/secret.env')
    expect(error()).toBeNull()
  })
})
