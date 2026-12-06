import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import { useEditorStore, type FileBuffer } from '../../src/renderer/src/stores/editor'
import { useGitBlameStore } from '../../src/renderer/src/stores/git-blame'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitChange, GitChangeKind, GitStatus } from '../../src/shared/git'
import type { BlameMenuState } from '../../src/shared/git-blame'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const change = (name: string, kind: GitChangeKind): GitChange => ({
  path: `/p/app/${name}`,
  originalPath: kind === 'renamed' ? '/p/app/old.ts' : null,
  kind,
  repository: null,
})

const repository = (
  changes: GitChange[],
  extra: { commit?: string | null; ignored?: string[] } = {},
): GitStatus => ({
  kind: 'repository',
  head: { branch: 'main', commit: extra.commit === undefined ? 'c1' : extra.commit },
  upstream: null,
  changes,
  total: changes.length,
  ignored: extra.ignored ?? [],
  untracked: [],
})

let status: GitStatus
let setBlameMenu: Mock<(state: BlameMenuState) => Promise<void>>
let toggleFromMenu: () => void

beforeEach(() => {
  setActivePinia(createPinia())
  status = repository([change('modified.ts', 'modified'), change('new.ts', 'added')])
  setBlameMenu = vi.fn(async () => {})
  toggleFromMenu = () => {}
  const events = new EventTarget()
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: {
      git: {
        status: vi.fn(async () => status),
        onChanged: vi.fn(() => () => {}),
        setBlameMenu,
        onToggleBlame: (listener: () => void) => {
          toggleFromMenu = listener
          return () => {}
        },
      },
      editor: {
        read: vi.fn(async () => ({ kind: 'text', text: 'a\n', version: 'v', eol: 'lf', bom: false })),
        watch: vi.fn(async () => {}),
        onChanged: () => () => {},
        onCloseTab: () => () => {},
      },
      projects: { close: async () => {} },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = async (): Promise<void> => {
  for (let round = 0; round < 3; round++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** The main process now answers this status. */
async function answer(next: GitStatus): Promise<void> {
  status = next
  await useGitStore().refresh(app.id)
  await settled()
}

/** Opens a tab, which comes to the front, and waits for the buffer to be there. */
async function open(name: string): Promise<FileBuffer> {
  const editor = useEditorStore()
  editor.openFile(app.id, `/p/app/${name}`)
  const buffer = editor.ensureBuffer(app.id, `/p/app/${name}`)
  if (!buffer) throw new Error('no buffer')
  await vi.waitFor(() => expect(buffer.status).toBe('ready'))
  return buffer
}

async function started() {
  const blame = useGitBlameStore()
  await useGitStore().refresh(app.id)
  await settled()
  return blame
}

const lastMenu = (): BlameMenuState | undefined => setBlameMenu.mock.calls.at(-1)?.[0]

describe('blame store: where it can be shown', () => {
  it('is for committed files, changed or not', async () => {
    const blame = await started()

    expect(blame.isAvailable(app.id, '/p/app/modified.ts')).toBe(true)
    expect(blame.isAvailable(app.id, '/p/app/untouched.ts')).toBe(true)
  })

  it('is not for files that git does not have yet, renames, conflicts and ignored files', async () => {
    await answer(
      repository(
        [
          change('new.ts', 'added'),
          change('renamed.ts', 'renamed'),
          change('conflict.ts', 'conflicted'),
        ],
        { ignored: ['/p/app/out'] },
      ),
    )
    const blame = await started()

    expect(blame.isAvailable(app.id, '/p/app/new.ts')).toBe(false)
    expect(blame.isAvailable(app.id, '/p/app/renamed.ts')).toBe(false)
    expect(blame.isAvailable(app.id, '/p/app/conflict.ts')).toBe(false)
    expect(blame.isAvailable(app.id, '/p/app/out/a.js')).toBe(false)
  })

  it('is not for a repository without a commit, and not without a repository', async () => {
    await answer(repository([], { commit: null }))
    const blame = await started()
    expect(blame.isAvailable(app.id, '/p/app/a.ts')).toBe(false)

    await answer({ kind: 'no-repository' })
    expect(blame.isAvailable(app.id, '/p/app/a.ts')).toBe(false)
  })
})

describe('blame store: the choice per tab', () => {
  it('is made for one tab, and can be taken back', async () => {
    const blame = await started()
    const first = await open('modified.ts')
    const second = await open('untouched.ts')

    blame.toggle(first)

    expect(blame.isShown(first)).toBe(true)
    expect(blame.isShown(second)).toBe(false)
    blame.toggle(first)
    expect(blame.isShown(first)).toBe(false)
  })

  it('does not show the column where blame is not available', async () => {
    const blame = await started()
    const created = await open('new.ts')

    blame.toggle(created)

    expect(blame.isShown(created)).toBe(false)
  })

  it('says "Blame anzeigen" or "Blame ausblenden" for the tab, and disables what cannot be shown', async () => {
    const blame = await started()
    const file = await open('modified.ts')
    const created = await open('new.ts')

    expect(blame.itemOf(file)).toEqual({ label: 'Blame anzeigen', disabled: false })
    blame.toggle(file)
    expect(blame.itemOf(file)).toEqual({ label: 'Blame ausblenden', disabled: false })
    expect(blame.itemOf(created)).toEqual({ label: 'Blame anzeigen', disabled: true })
  })

  it('is forgotten when the tab is closed and opened again', async () => {
    const blame = await started()
    const file = await open('modified.ts')
    blame.toggle(file)

    await useEditorStore().closeFile(app.id, '/p/app/modified.ts')
    const again = await open('modified.ts')

    expect(blame.isShown(again)).toBe(false)
  })
})

describe('blame store: the menu', () => {
  it('tells the main process about the file in front', async () => {
    const blame = await started()
    expect(lastMenu()).toEqual({ available: false, shown: false })

    const file = await open('modified.ts')
    await settled()
    expect(lastMenu()).toEqual({ available: true, shown: false })

    blame.toggle(file)
    await settled()
    expect(lastMenu()).toEqual({ available: true, shown: true })

    await open('new.ts')
    await settled()
    expect(lastMenu()).toEqual({ available: false, shown: false })
  })

  it('does not repeat itself when the status is read again with the same result', async () => {
    await started()
    await open('modified.ts')
    await settled()
    const calls = setBlameMenu.mock.calls.length

    await answer(repository([change('modified.ts', 'modified'), change('new.ts', 'added')]))
    await answer(repository([change('modified.ts', 'modified')]))

    expect(setBlameMenu.mock.calls.length).toBe(calls)
  })

  it('toggles the file in front when the menu item is chosen', async () => {
    const blame = await started()
    const file = await open('modified.ts')

    toggleFromMenu()
    expect(blame.isShown(file)).toBe(true)
    toggleFromMenu()
    expect(blame.isShown(file)).toBe(false)
  })

  it('has the item in "Darstellung", saying what it does and working only where it can', () => {
    const toggle = vi.fn()
    const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
      template.flatMap((item) =>
        Array.isArray(item.submenu) ? [item, ...items(item.submenu)] : [item],
      )
    const find = (state: BlameMenuState): MenuItemConstructorOptions | undefined =>
      items(
        applicationMenuTemplate(() => {}, () => {}, { current: 'system', choose: () => {} }, { state, toggle }),
      ).find((item) => item.id === 'toggle-blame')

    expect(find({ available: true, shown: false })).toMatchObject({
      label: 'Blame anzeigen',
      enabled: true,
    })
    expect(find({ available: true, shown: true })).toMatchObject({
      label: 'Blame ausblenden',
      enabled: true,
    })
    expect(find({ available: false, shown: false })).toMatchObject({
      label: 'Blame anzeigen',
      enabled: false,
    })
    // Hidden again even where it could not be shown anew.
    expect(find({ available: false, shown: true })).toMatchObject({
      label: 'Blame ausblenden',
      enabled: true,
    })
    ;(find({ available: true, shown: false })?.click as () => void)()
    expect(toggle).toHaveBeenCalledOnce()
  })
})
