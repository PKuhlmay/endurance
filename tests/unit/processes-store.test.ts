// What the title bar makes of the running processes (IDE-206).
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { runTime } from '../../src/renderer/src/processes/format'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'
import { useProcessesStore } from '../../src/renderer/src/stores/processes'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { useTerminalStore } from '../../src/renderer/src/stores/terminal'
import type { ProcessesApi, RunningProcess } from '../../src/shared/processes'
import type { TerminalExit } from '../../src/shared/terminal'
import { fakeBridge } from './fake-bridge'

// xterm.js needs a real page.
vi.mock('../../src/renderer/src/terminal/xterm-display', () => ({
  createTerminalDisplay: () => ({
    size: { cols: 80, rows: 24 },
    setTitle() {},
    receive() {},
    notice() {},
    dispose() {},
  }),
}))
const said = vi.hoisted(() => [] as string[])
vi.mock('../../src/renderer/src/a11y/announcer', () => ({ announce: (text: string) => void said.push(text) }))

const projects = ['weather', 'music'].map((id) => ({ id, root: `/dev/${id}`, name: id }))

let changed: (processes: RunningProcess[]) => void
let exit: (event: TerminalExit) => void
let runs: string[]
let bridge: { [Key in keyof ProcessesApi]: ReturnType<typeof vi.fn<ProcessesApi[Key]>> }

const running = (over: Partial<RunningProcess>): RunningProcess => ({
  id: 'p1',
  projectId: 'weather',
  terminalId: 't1',
  source: 'shell',
  session: null,
  name: 'pnpm dev',
  startedAt: 0,
  ports: [],
  state: 'running',
  ...over,
})

beforeEach(async () => {
  said.length = 0
  runs = []
  setActivePinia(createPinia())
  bridge = {
    watch: vi.fn<ProcessesApi['watch']>(),
    detail: vi.fn<ProcessesApi['detail']>(),
    stop: vi.fn<ProcessesApi['stop']>(async () => true),
    stopAll: vi.fn<ProcessesApi['stopAll']>(async () => true),
    openPort: vi.fn<ProcessesApi['openPort']>(),
    onChanged: vi.fn<ProcessesApi['onChanged']>((listener) => {
      changed = listener
      return () => {}
    }),
  }
  const fake = fakeBridge() as Record<string, Record<string, unknown>>
  const terminal = {
    onData: () => () => {},
    onExit: (listener: typeof exit) => {
      exit = listener
      return () => {}
    },
    runScript: async (_project: string, id: string, _size: unknown, _file: string, title: string) => {
      runs.push(id)
      return { title }
    },
    resize: () => {},
    write: () => {},
  }
  vi.stubGlobal('window', {
    endurance: new Proxy(fake, {
      get: (target, domain: string) =>
        domain === 'processes' ? bridge : domain === 'terminal' ? terminal : target[domain],
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show(projects)
  useProcessesStore().start()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

/** Runs the script "dev" of a project and returns the id of its terminal. */
async function runDev(projectId: string): Promise<string> {
  useTerminalStore().runScript(projectId, 'package.json', 'dev')
  await settle()
  return runs.at(-1) ?? ''
}
/** A script of the project that is not in front, which has ended with an error. */
async function crashInMusic(): Promise<string> {
  const terminalId = await runDev('music')
  changed([running({ projectId: 'music', terminalId, source: 'script' })])
  changed([])
  exit({ id: terminalId, exitCode: 1, signal: null })
  await nextTick()
  return terminalId
}

describe('processes store, what the title bar shows', () => {
  it('shows nothing while nothing runs', () => {
    expect(useProcessesStore().front).toEqual({ kind: 'none' })
  })

  it('shows what has started last in the project in front, and how much more there is', () => {
    changed([
      running({ id: 'p1' }),
      running({ id: 'p2', name: 'pnpm test --watch' }),
      running({ id: 'p3', projectId: 'music', name: 'docker compose up' }),
    ])
    expect(useProcessesStore().front).toMatchObject({
      kind: 'running',
      process: { id: 'p2' },
      more: 2,
    })
  })

  it('shows only a number for what runs in other projects', () => {
    changed([running({ projectId: 'music' })])
    expect(useProcessesStore().front).toEqual({ kind: 'others', count: 1 })
    useProjectsStore().activate('music')
    expect(useProcessesStore().front).toMatchObject({ kind: 'running', process: { id: 'p1' }, more: 0 })
  })

  it('groups the list by project, the one in front first', () => {
    changed([running({ id: 'p1' }), running({ id: 'p2', projectId: 'music' })])
    const names = (): string[] => useProcessesStore().groups.map(({ project }) => project.name)
    expect(names()).toEqual(['weather', 'music'])
    useProjectsStore().activate('music')
    expect(names()).toEqual(['music', 'weather'])
  })
})

describe('processes store, a script that crashes', () => {
  it('is shown under the name it ran with, until its terminal has been in view', async () => {
    const terminalId = await crashInMusic()
    const store = useProcessesStore()
    expect(store.front).toEqual({ kind: 'others', count: 1 })
    expect(store.groups[0]?.crashed).toEqual([
      { projectId: 'music', terminalId, name: 'pnpm dev', exitCode: 1 },
    ])
    expect(said).toEqual(['„pnpm dev“ ist abgestürzt'])

    useProjectsStore().activate('music')
    expect(store.front).toEqual({ kind: 'none' })
    useProjectsStore().activate('weather')
    expect(store.front).toEqual({ kind: 'none' })
  })

  it('goes on being shown in its own project while the terminals are folded away', async () => {
    useLayoutStore().showBottom('terminal')
    await crashInMusic()
    useLayoutStore().toggleBottom('terminal')
    useProjectsStore().activate('music')
    expect(useProcessesStore().front).toMatchObject({ kind: 'crashed', script: { name: 'pnpm dev' } })
  })

  it('is not a crash if it was stopped from here, or has ended well', async () => {
    const store = useProcessesStore()
    const stopped = await runDev('music')
    const process = running({ projectId: 'music', terminalId: stopped, source: 'script' })
    changed([process])
    await store.stop(process)
    expect(bridge.stop).toHaveBeenCalledExactlyOnceWith('p1', false)
    changed([])
    exit({ id: stopped, exitCode: 130, signal: null })
    expect(store.front).toEqual({ kind: 'none' })

    const done = await runDev('music')
    exit({ id: done, exitCode: 0, signal: null })
    expect(store.front).toEqual({ kind: 'none' })
  })
})

describe('processes store, what the user does', () => {
  it('starts a running script again once it has ended', async () => {
    const store = useProcessesStore()
    const terminalId = await runDev('music')
    changed([running({ projectId: 'music', terminalId, source: 'script' })])
    await store.restart('music', terminalId)
    expect(bridge.stop).toHaveBeenCalledExactlyOnceWith('p1', false)
    expect(runs).toHaveLength(1)

    exit({ id: terminalId, exitCode: 130, signal: null })
    await settle()
    expect(runs).toHaveLength(2)
    // Once: when it ends again, it stays so.
    exit({ id: runs[1] ?? '', exitCode: 0, signal: null })
    await settle()
    expect(runs).toHaveLength(2)
  })

  it('starts a crashed script again at once', async () => {
    const terminalId = await crashInMusic()
    await useProcessesStore().restart('music', terminalId)
    expect(bridge.stop).not.toHaveBeenCalled()
    expect(runs).toHaveLength(2)
    expect(useProcessesStore().front).toEqual({ kind: 'none' })
  })

  it('brings the terminal to the front, in another project and with the pane unfolded', async () => {
    const terminalId = await runDev('music')
    await runDev('music')
    useLayoutStore().toggleBottom('terminal')
    useProcessesStore().jump('music', terminalId)
    expect(useProjectsStore().activeId).toBe('music')
    expect(useLayoutStore().bottomShown.terminal).toBe(true)
    expect(useTerminalStore().stateOf('music')?.activeId).toBe(terminalId)
  })

  it('says that something could not be stopped', async () => {
    bridge.stop.mockRejectedValueOnce(new Error('no'))
    const store = useProcessesStore()
    expect(await store.stop(running({}))).toBe(false)
    expect(store.error).toBe('„pnpm dev“ konnte nicht gestoppt werden.')
    store.showDetail(true)
    expect(store.error).toBeNull()
  })

  it('tells a screen reader what became of a process that was asked to end', () => {
    changed([running({ state: 'ending' })])
    changed([running({ state: 'stuck' })])
    expect(said).toEqual(['„pnpm dev“ reagiert nicht. „Sofort beenden“ steht bereit.'])
    changed([])
    expect(said.at(-1)).toBe('„pnpm dev“ ist beendet')
    // What ends by itself is no news.
    said.length = 0
    changed([running({})])
    changed([])
    expect(said).toEqual([])
  })
})

describe('the time a process has run', () => {
  it.each([
    [45_900, '45 s'],
    [12 * 60_000, '12 min'],
    [125 * 60_000, '2 h 5 min'],
    [24 * 3_600_000, '1 Tag'],
    [50 * 3_600_000, '2 Tage'],
    [-5, '0 s'],
  ])('writes %i ms as "%s"', (ms, text) => {
    expect(runTime(ms)).toBe(text)
  })
})
