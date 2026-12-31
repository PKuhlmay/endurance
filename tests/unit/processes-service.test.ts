// Following and stopping what runs (IDE-206), on a process table that the test makes up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProcessesService, type ProcessesService } from '../../src/main/processes/service'
import type { ProcessRow } from '../../src/main/processes/table'
import type { RunningTerminal } from '../../src/main/terminal/host'
import type { RunningProcess } from '../../src/shared/processes'

const appPid = 100
const pace = { idle: 3000, detail: 1000, ending: 500 }

interface Program {
  pid: number
  ppid: number
  pgid?: number
  tpgid?: number
  hasTerminal?: boolean
  startedAt: number
  command: string
}

let programs: Program[]
let terminals: RunningTerminal[]
let projects: string[]
let ports: Map<number, number[]>
let readable: boolean
let reads: number
let published: RunningProcess[][]
let signals: [number, NodeJS.Signals][]
let service: ProcessesService

const shown = (): RunningProcess[] => published.at(-1) ?? []

function rows(): ProcessRow[] {
  return programs.map(({ pid, ppid, pgid = pid, tpgid = 0, hasTerminal = false, startedAt, command }) => ({
    pid,
    ppid,
    pgid,
    tpgid,
    hasTerminal,
    zombie: false,
    // Whole seconds, as `ps` says it.
    elapsedMs: Math.floor((Date.now() - startedAt) / 1000) * 1000,
    command,
  }))
}

const terminal = (over: Partial<RunningTerminal>): RunningTerminal => ({
  id: 'terminal-1',
  projectId: 'weather',
  kind: 'shell',
  title: '',
  pid: 200,
  write: vi.fn(),
  ...over,
})

/** A shell with `pnpm dev` in the foreground, whose server has a process group of its own. */
function devInShell(): void {
  terminals = [terminal({})]
  programs = [
    { pid: appPid, ppid: 1, startedAt: 0, command: 'Endurance' },
    { pid: 200, ppid: 100, tpgid: 210, hasTerminal: true, startedAt: Date.now(), command: '-zsh' },
    { pid: 210, ppid: 200, tpgid: 210, hasTerminal: true, startedAt: Date.now(), command: 'pnpm dev' },
    { pid: 211, ppid: 210, startedAt: Date.now(), command: 'node server.js' },
  ]
}

/** A Claude session with an MCP server and `pnpm dev`. */
function devInClaude(): void {
  terminals = [terminal({ kind: 'claude', title: 'Sitzung 1' })]
  programs = [
    { pid: appPid, ppid: 1, startedAt: 0, command: 'Endurance' },
    { pid: 200, ppid: 100, tpgid: 200, hasTerminal: true, startedAt: Date.now(), command: 'claude' },
    { pid: 201, ppid: 200, pgid: 200, startedAt: Date.now(), command: 'node mcp.js' },
    { pid: 210, ppid: 200, startedAt: Date.now(), command: "/bin/zsh -c eval 'pnpm dev' < /dev/null" },
    { pid: 211, ppid: 210, pgid: 210, startedAt: Date.now(), command: 'pnpm dev' },
  ]
}

const later = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const end = (...pids: number[]): void => {
  programs = programs.filter(({ pid }) => !pids.includes(pid))
}

function create(over: Partial<Parameters<typeof createProcessesService>[0]> = {}): void {
  service = createProcessesService({
    terminals: () => terminals,
    projects: () => projects,
    readTable: async () => {
      reads++
      return readable ? rows() : null
    },
    readPorts: async (pids) => new Map([...ports].filter(([pid]) => pids.includes(pid))),
    signal: (target, signal) => void signals.push([target, signal]),
    publish: (processes) => void published.push(processes),
    pace,
    ownPid: appPid,
    ...over,
  })
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 })
  programs = []
  terminals = []
  projects = ['weather']
  ports = new Map()
  readable = true
  reads = 0
  published = []
  signals = []
  create()
})
afterEach(() => {
  service.dispose()
  vi.useRealTimers()
})

describe('processes domain, what the list shows', () => {
  it('shows a job of a terminal once it has run for two seconds', async () => {
    devInShell()
    const startedAt = Date.now()
    service.watch(true)
    await later(0)
    expect(shown()).toEqual([])

    await later(3000)
    expect(shown()).toHaveLength(1)
    expect(shown()[0]).toMatchObject({
      projectId: 'weather',
      terminalId: 'terminal-1',
      source: 'shell',
      session: null,
      name: 'pnpm dev',
      startedAt,
      ports: [],
      state: 'running',
    })

    end(210, 211)
    await later(3000)
    expect(shown()).toEqual([])
  })

  it('shows a command of Claude after 15 seconds', async () => {
    devInClaude()
    service.watch(true)
    await later(12_000)
    expect(shown()).toEqual([])
    await later(3000)
    expect(shown().map(({ name, session }) => [name, session])).toEqual([['pnpm dev', 'Sitzung 1']])
  })

  it('shows a command of Claude at once when it opens a port, also in a process below it', async () => {
    devInClaude()
    programs.push({ pid: 212, ppid: 211, startedAt: Date.now(), command: 'node server.js' })
    ports.set(212, [5173])
    // The port of an MCP server says nothing.
    ports.set(201, [9999])
    service.watch(true)
    await later(0)
    expect(shown()).toHaveLength(1)
    expect(shown()[0]?.ports).toEqual([5173])
  })

  it('says nothing again while nothing has changed, but does after a reload of the page', async () => {
    devInShell()
    service.watch(true)
    await later(3000)
    const count = published.length
    await later(9000)
    expect(published).toHaveLength(count)

    service.watch(true)
    await later(0)
    expect(published).toHaveLength(count + 1)
  })

  it('reads nothing in a hidden window, and faster while the list is open', async () => {
    devInShell()
    await later(10_000)
    expect(reads).toBe(0)

    service.watch(true)
    await later(0)
    expect(reads).toBe(1)
    service.detail(true)
    await later(0)
    expect(reads).toBe(2)
    await later(2000)
    expect(reads).toBe(4)

    service.watch(false)
    await later(10_000)
    expect(reads).toBe(4)
  })

  it('reads no process table while no terminal runs', async () => {
    service.watch(true)
    await later(9000)
    expect(reads).toBe(0)
    expect(shown()).toEqual([])
  })

  it('keeps the list when the process table cannot be read', async () => {
    devInShell()
    service.watch(true)
    await later(3000)
    readable = false
    await later(6000)
    expect(shown()).toHaveLength(1)
  })

  it('keeps a command of Claude whose shell has ended', async () => {
    devInClaude()
    service.watch(true)
    await later(15_000)
    end(210)
    programs = programs.map((each) => (each.pid === 211 ? { ...each, ppid: 1 } : each))
    await later(3000)
    expect(shown().map(({ name }) => name)).toEqual(['pnpm dev'])
    // Also when the session itself is gone.
    terminals = []
    end(200, 201)
    await later(3000)
    expect(shown().map(({ name }) => name)).toEqual(['pnpm dev'])

    projects = []
    await later(3000)
    expect(shown()).toEqual([])
  })
})

describe('processes domain, stopping', () => {
  async function listed(): Promise<string> {
    service.watch(true)
    await later(15_000)
    const [first] = shown()
    if (!first) throw new Error('nothing is listed')
    return first.id
  }

  it('interrupts the whole tree of a terminal job, but neither the shell nor the app', async () => {
    devInShell()
    const id = await listed()
    expect(await service.stop(id, false)).toBe(true)
    expect(signals.filter(([, signal]) => signal === 'SIGINT').map(([target]) => target).sort()).toEqual([-210, -211])
    const reached = signals.map(([target]) => Math.abs(target))
    expect(reached).not.toContain(200)
    expect(reached).not.toContain(appPid)
    expect(shown()[0]?.state).toBe('ending')

    end(210, 211)
    await later(500)
    expect(shown()).toEqual([])
  })

  it('reaches a process in the group of the shell alone, and not that group', async () => {
    devInShell()
    programs = programs.map((each) => (each.pid === 211 ? { ...each, pgid: 200 } : each))
    const id = await listed()
    await service.stop(id, false)
    expect(signals.filter(([, signal]) => signal === 'SIGINT').map(([target]) => target).sort()).toEqual([-210, 211])
  })

  it('terminates a command of Claude, which would ignore an interrupt, and not claude', async () => {
    devInClaude()
    const id = await listed()
    await service.stop(id, false)
    expect(signals.filter(([, signal]) => signal === 'SIGTERM')).toEqual([[-210, 'SIGTERM']])
    expect(signals.map(([target]) => Math.abs(target))).not.toContain(200)
  })

  it('offers the hard way after five seconds, and never takes it by itself', async () => {
    devInShell()
    const id = await listed()
    await service.stop(id, false)
    await later(4500)
    expect(shown()[0]?.state).toBe('ending')
    await later(1000)
    expect(shown()[0]?.state).toBe('stuck')
    await later(20_000)
    expect(signals.some(([, signal]) => signal === 'SIGKILL')).toBe(false)

    signals.length = 0
    await service.stop(id, true)
    expect(signals.filter(([, signal]) => signal === 'SIGKILL').map(([target]) => target).sort()).toEqual([-210, -211])
  })

  it('goes on showing a server that outlives the command that started it, and still reaches it', async () => {
    devInShell()
    const id = await listed()
    await service.stop(id, false)
    end(210)
    programs = programs.map((each) => (each.pid === 211 ? { ...each, ppid: 1 } : each))
    await later(6000)
    expect(shown()).toMatchObject([{ id, name: 'pnpm dev', state: 'stuck' }])
    signals.length = 0
    await service.stop(id, true)
    expect(signals).toEqual([[-211, 'SIGKILL']])
  })

  it('leaves a process alone that has got the pid of an ended one', async () => {
    devInShell()
    const id = await listed()
    end(210, 211)
    programs.push({ pid: 210, ppid: 1, startedAt: Date.now() + 60_000, command: 'something else' })
    vi.setSystemTime(Date.now() + 61_000)
    expect(await service.stop(id, false)).toBe(false)
    expect(signals).toEqual([])
  })

  it('knows no entry but its own', async () => {
    devInShell()
    await listed()
    expect(await service.stop('210', true)).toBe(false)
    expect(signals).toEqual([])
  })

  it('gives the address of a port that an entry has, and of no other', async () => {
    devInShell()
    ports.set(211, [5173])
    const id = await listed()
    expect(service.portUrl(id, 5173)).toBe('http://localhost:5173')
    expect(service.portUrl(id, 22)).toBeNull()
    expect(service.portUrl('x', 5173)).toBeNull()
  })

  it('writes Ctrl+C where there are no signals, and ends the tree the hard way', async () => {
    const endTree = vi.fn()
    service.dispose()
    create({ endTree })
    devInShell()
    const id = await listed()
    await service.stop(id, false)
    expect(terminals[0]?.write).toHaveBeenCalledWith('\x03')
    await service.stop(id, true)
    expect(endTree).toHaveBeenCalledWith(210)
    expect(signals).toEqual([])
  })
})
