import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { computed, nextTick, onScopeDispose, reactive, ref, watch } from 'vue'
import { createProjectStates } from '../../src/renderer/src/stores/project-state'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { Project, ProjectsApi } from '../../src/shared/projects'

const project = (name: string): Project => ({ id: `id-${name}`, root: `/p/${name}`, name })
const [weather, cash, photos] = [project('weather'), project('cash'), project('photos')]

type Bridge = { [K in keyof ProjectsApi]: Mock<ProjectsApi[K]> }
let bridge: Bridge

beforeEach(() => {
  setActivePinia(createPinia())
  bridge = {
    list: vi.fn(async () => []),
    openDialog: vi.fn(async () => ({ opened: [], failed: [] })),
    openPath: vi.fn(async (path: string) => project(path.slice('/p/'.length))),
    close: vi.fn(async () => {}),
  }
  vi.stubGlobal('window', { endurance: { projects: bridge } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ids = (): string[] => useProjectsStore().projects.map((each) => each.id)

describe('projects store: opening', () => {
  it('starts empty and not loaded', () => {
    const store = useProjectsStore()
    expect([store.projects, store.activeId, store.active, store.loaded]).toEqual([
      [],
      null,
      null,
      false,
    ])
    store.show([weather])
    expect(store.active).toEqual(weather)
  })

  it('takes over the projects that are open in the main process', async () => {
    bridge.list.mockResolvedValue([weather, cash])
    const store = useProjectsStore()

    await store.load()

    expect(ids()).toEqual([weather.id, cash.id])
    expect(store.activeId).toBe(weather.id)
    expect(store.loaded).toBe(true)
  })

  it('is loaded, with a message, when the list cannot be read', async () => {
    bridge.list.mockRejectedValue(new Error('blocked'))
    const store = useProjectsStore()

    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.error).toBe('Die geöffneten Projekte konnten nicht geladen werden.')
  })

  it('adds the folders chosen in the dialog and shows the first of them', async () => {
    const store = useProjectsStore()
    store.show([weather])
    bridge.openDialog.mockResolvedValue({ opened: [cash, photos], failed: [] })

    await store.openFromDialog()

    expect(ids()).toEqual([weather.id, cash.id, photos.id])
    expect(store.activeId).toBe(cash.id)
  })

  it('changes nothing when the dialog is cancelled', async () => {
    const store = useProjectsStore()
    store.show([weather, cash])
    store.activate(cash.id)

    await store.openFromDialog()

    expect(bridge.openDialog).toHaveBeenCalledOnce()
    expect(ids()).toEqual([weather.id, cash.id])
    expect(store.activeId).toBe(cash.id)
  })

  it('only activates the tab of a project that is open already', () => {
    const store = useProjectsStore()
    store.show([weather, cash])

    store.show([{ ...cash }])

    expect(ids()).toEqual([weather.id, cash.id])
    expect(store.activeId).toBe(cash.id)
  })

  it('keeps the object of an open project, so its views stay', () => {
    const store = useProjectsStore()
    store.show([weather])
    const before = store.projects[0]

    store.show([{ ...weather }, cash])

    expect(store.projects).toHaveLength(2)
    expect(store.projects[0]).toBe(before)
  })

  it('opens several paths as tabs and reports the ones that fail', async () => {
    bridge.openPath.mockImplementation(async (path) => {
      if (path === '/p/gone') throw new Error('not allowed')
      return project(path.slice('/p/'.length))
    })
    const store = useProjectsStore()

    const failed = await store.openPaths(['/p/weather', '/p/gone', '/p/cash'])

    expect(failed).toEqual(['/p/gone'])
    expect(ids()).toEqual([weather.id, cash.id])
    expect(store.activeId).toBe(weather.id)
    expect(store.error).toBe('Ordner konnte nicht geöffnet werden: /p/gone')
  })

  it('names the folders that the dialog could not open, until the next success', async () => {
    const store = useProjectsStore()
    bridge.openDialog.mockResolvedValueOnce({ opened: [], failed: ['/p/a', '/p/b'] })

    await store.openFromDialog()
    expect(store.error).toBe('Ordner konnte nicht geöffnet werden: /p/a, /p/b')

    bridge.openDialog.mockResolvedValueOnce({ opened: [weather], failed: [] })
    await store.openFromDialog()
    expect(store.error).toBeNull()
  })

  it('records a dialog that cannot be shown instead of throwing', async () => {
    bridge.openDialog.mockRejectedValue(new Error('no window'))
    const store = useProjectsStore()

    await store.openFromDialog()

    expect(store.error).toBe('Der Ordner-Dialog konnte nicht geöffnet werden.')
  })

  it('activates only projects that are open', () => {
    const store = useProjectsStore()
    store.show([weather, cash])

    store.activate(cash.id)
    expect(store.active).toEqual(cash)
    store.activate('unknown')
    expect(store.active).toEqual(cash)
  })

  it('finds an open project by its id', () => {
    const store = useProjectsStore()
    store.show([weather, cash])

    expect(store.find(cash.id)).toEqual(cash)
    expect(store.find('unknown')).toBeUndefined()
  })
})

describe('projects store: closing', () => {
  function withThree(activeId = cash.id) {
    const store = useProjectsStore()
    store.show([weather, cash, photos])
    store.activate(activeId)
    return store
  }

  it('removes the tab and tells the main process', async () => {
    const store = withThree()

    await expect(store.close(cash.id)).resolves.toBe(true)

    expect(ids()).toEqual([weather.id, photos.id])
    expect(bridge.close).toHaveBeenCalledExactlyOnceWith(cash.id)
  })

  it.each([
    ['the right neighbour of the active one', cash.id, cash.id, photos.id],
    ['the left neighbour when the last one was active', photos.id, photos.id, cash.id],
    ['the same one when another tab is closed', weather.id, photos.id, weather.id],
  ])('activates %s', async (_label, active, closing, expected) => {
    const store = withThree(active)

    await store.close(closing)

    expect(store.activeId).toBe(expected)
  })

  it('has no active project after the last one', async () => {
    const store = useProjectsStore()
    store.show([weather])

    await store.close(weather.id)

    expect([store.projects, store.activeId]).toEqual([[], null])
  })

  it('does nothing for a project that is not open', async () => {
    const store = withThree()

    await expect(store.close('unknown')).resolves.toBe(false)

    expect(ids()).toHaveLength(3)
    expect(bridge.close).not.toHaveBeenCalled()
  })

  it.each([
    ['says no', () => false],
    ['says no later', async () => false],
  ])('stays open when a guard %s', async (_label, answer) => {
    const store = withThree()
    const guard = vi.fn(answer)
    const closed = vi.fn()
    store.registerCloseGuard(guard)
    store.onDidClose(closed)

    await expect(store.close(cash.id)).resolves.toBe(false)

    expect(guard).toHaveBeenCalledExactlyOnceWith(cash)
    expect(ids()).toHaveLength(3)
    expect(closed).not.toHaveBeenCalled()
    expect(bridge.close).not.toHaveBeenCalled()
  })

  it('closes when every guard agrees, and stops at the first that does not', async () => {
    const store = withThree()
    const asked: string[] = []
    let allow = false
    store.registerCloseGuard(() => (asked.push('first'), allow))
    store.registerCloseGuard(() => (asked.push('second'), true))

    await store.close(cash.id)
    expect(asked).toEqual(['first'])

    allow = true
    await expect(store.close(cash.id)).resolves.toBe(true)
    expect(asked).toEqual(['first', 'first', 'second'])
  })

  it('stays open, with a message, when a guard fails', async () => {
    const store = withThree()
    store.registerCloseGuard(() => {
      throw new Error('could not ask')
    })

    await expect(store.close(cash.id)).resolves.toBe(false)

    expect(ids()).toHaveLength(3)
    expect(store.error).toBe('„cash“ bleibt offen: Beim Schließen ist ein Fehler aufgetreten.')
  })

  it('no longer asks a guard that was removed', async () => {
    const store = withThree()
    const guard = vi.fn(() => false)
    store.registerCloseGuard(guard)()

    await expect(store.close(cash.id)).resolves.toBe(true)

    expect(guard).not.toHaveBeenCalled()
  })

  it('asks only once while the answer for a project is pending', async () => {
    const store = withThree()
    let answer: (value: boolean) => void = () => {}
    const guard = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    store.registerCloseGuard(guard)

    const first = store.close(cash.id)
    const second = store.close(cash.id)
    await nextTick()
    answer(true)

    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    expect(guard).toHaveBeenCalledOnce()
    expect(bridge.close).toHaveBeenCalledOnce()
  })

  it('asks again after a veto', async () => {
    const store = withThree()
    const guard = vi.fn(() => false)
    store.registerCloseGuard(guard)

    await store.close(cash.id)
    await store.close(cash.id)

    expect(guard).toHaveBeenCalledTimes(2)
  })

  it('cleans up before the main process takes the access away', async () => {
    const store = withThree()
    const order: string[] = []
    store.onDidClose((closed) => order.push(`cleanup ${closed.name}, open: ${ids().length}`))
    bridge.close.mockImplementation(async () => {
      order.push('main')
    })

    await store.close(cash.id)

    expect(order).toEqual(['cleanup cash, open: 2', 'main'])
  })

  it('removes the tab even if the main process fails, and says so', async () => {
    bridge.close.mockRejectedValue(new Error('blocked'))
    const store = withThree()

    await store.close(cash.id)

    expect(ids()).toHaveLength(2)
    expect(store.error).toBe('„cash“ konnte nicht vollständig geschlossen werden.')
  })
})

describe('state per project', () => {
  it('is one object per open project, created on first use', () => {
    useProjectsStore().show([weather, cash])
    const create = vi.fn((owner: Project) => ({ owner: owner.name, count: 0 }))
    const states = createProjectStates(create)
    expect(create).not.toHaveBeenCalled()

    const first = states.of(weather.id)

    expect(first).toEqual({ owner: 'weather', count: 0 })
    expect(states.of(weather.id)).toBe(first)
    expect(states.of(cash.id)).not.toBe(first)
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('does not exist for a project that is not open, so nothing late can revive it', async () => {
    const store = useProjectsStore()
    store.show([weather])
    const create = vi.fn(() => ({}))
    const states = createProjectStates(create)
    expect(states.of(weather.id)).toBeDefined()

    await store.close(weather.id)

    expect(states.of(weather.id)).toBeUndefined()
    expect(states.of('unknown')).toBeUndefined()
    expect(create).toHaveBeenCalledOnce()
  })

  it('survives switching, and starts over after closing and opening again', async () => {
    const store = useProjectsStore()
    store.show([weather, cash])
    const states = createProjectStates(() => reactive({ count: 0 }))
    const state = states.of(weather.id)
    if (state) state.count = 5

    store.activate(cash.id)
    store.activate(weather.id)
    expect(states.of(weather.id)?.count).toBe(5)

    await store.close(weather.id)
    store.show([{ ...weather }])
    expect(states.of(weather.id)?.count).toBe(0)
  })

  it('runs onScopeDispose and stops its watchers when the project closes', async () => {
    const store = useProjectsStore()
    store.show([weather, cash])
    const disposed: string[] = []
    const seen: string[] = []
    const source = ref(0)
    const states = createProjectStates((owner) => {
      watch(source, () => seen.push(owner.name), { flush: 'sync' })
      onScopeDispose(() => disposed.push(owner.name))
      return {}
    })
    states.of(weather.id)
    states.of(cash.id)

    await store.close(weather.id)
    source.value++

    expect(disposed).toEqual(['weather'])
    expect(seen).toEqual(['cash'])
  })

  it('stays reactive through a computed, also across closing and opening again', async () => {
    const store = useProjectsStore()
    store.show([weather])
    const states = createProjectStates(() => reactive({ count: 0 }))
    const count = computed(() => states.of(weather.id)?.count ?? -1)
    expect(count.value).toBe(0)

    const state = states.of(weather.id)
    if (state) state.count = 3
    expect(count.value).toBe(3)

    await store.close(weather.id)
    expect(count.value).toBe(-1)
    store.show([{ ...weather }])
    expect(count.value).toBe(0)
  })
})
