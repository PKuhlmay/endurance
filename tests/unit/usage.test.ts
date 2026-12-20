import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseProcessTable, summarizeTree } from '../../src/main/usage/processes'
import { createUsageService } from '../../src/main/usage/service'
import {
  formatCpu,
  formatMemory,
  memoryFootnote,
  usageLabel,
  usageTooltip,
} from '../../src/renderer/src/usage/format'
import { useUsageStore } from '../../src/renderer/src/stores/usage'
import type { AppUsage, UsagePart } from '../../src/shared/usage'

const MB = 1024 * 1024
const part = (processes: number, memoryMb: number, cpuPercent: number): UsagePart => ({
  processes,
  memoryBytes: memoryMb * MB,
  cpuPercent,
})
const usage = (main: UsagePart, electron: UsagePart, programs: UsagePart): AppUsage => ({
  main,
  electron,
  programs,
  processes: [],
  others: part(0, 0, 0),
  memoryBasis: 'rss',
  total: {
    processes: main.processes + electron.processes + programs.processes,
    memoryBytes: main.memoryBytes + electron.memoryBytes + programs.memoryBytes,
    cpuPercent: main.cpuPercent + electron.cpuPercent + programs.cpuPercent,
  },
})

const app = '/Applications/Endurance.app/Contents'
// What `ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=` prints: a main process (100) with two
// Electron helpers, a shell with a child of its own, a stranger, and the ps that read the table.
const table = [
  `    1     0   9000   0.1 /sbin/launchd`,
  `  100     1 204800   2.5 ${app}/MacOS/Endurance`,
  `  101   100 307200  10.0 ${app}/Frameworks/Endurance Helper (Renderer).app/Contents/MacOS/Endurance Helper (Renderer) --type=renderer`,
  `  102   100  51200   0.5 ${app}/Frameworks/Endurance Helper (GPU).app/Contents/MacOS/Endurance Helper (GPU) --type=gpu-process`,
  `  200   100  10240   0.0 /bin/zsh -l -i`,
  `  201   200  20480  12.5 node /Users/someone/dev/app/server.js --port 3000`,
  `  300     1  99999  99.0 /usr/bin/other`,
  `  400   100   1024   0.0 /bin/ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=`,
].join('\n')

describe('usage domain, process table', () => {
  it('reads pid, parent, memory in KB, CPU and the whole command of every line', () => {
    const rows = parseProcessTable(table)

    expect(rows).toHaveLength(8)
    expect(rows[1]).toEqual({
      pid: 100,
      ppid: 1,
      rssKb: 204800,
      cpuPercent: 2.5,
      command: `${app}/MacOS/Endurance`,
    })
    expect(rows[5]?.command).toBe('node /Users/someone/dev/app/server.js --port 3000')
  })

  it('reads a decimal comma and skips lines that are not rows', () => {
    const rows = parseProcessTable('  7  1  512  3,5 /bin/zsh\n\ngarbage\n  x  1  2  3 /bin/y\n')

    expect(rows).toEqual([{ pid: 7, ppid: 1, rssKb: 512, cpuPercent: 3.5, command: '/bin/zsh' }])
  })

  it('sums the main process, its Electron helpers and the programs below it', () => {
    const result = summarizeTree(parseProcessTable(table), 100, 400)

    expect(result.main).toEqual(part(1, 200, 2.5))
    expect(result.electron).toEqual(part(2, 350, 10.5))
    // The shell and the node program below it; not the stranger, not the ps that listed.
    expect(result.programs).toEqual(part(2, 30, 12.5))
    expect(result.total).toEqual(part(5, 580, 25.5))
    // A main process that is not in the table is an empty result, not an error.
    expect(summarizeTree(parseProcessTable(table), 999).total).toEqual(part(0, 0, 0))
  })

  it('counts the ps that listed the table unless it is told to leave it out', () => {
    expect(summarizeTree(parseProcessTable(table), 100).programs.processes).toBe(3)
  })

  it('does not loop on a table in which a process is its own ancestor', () => {
    const rows = parseProcessTable(
      ['  10  11  100  1.0 /a', '  11  10  100  1.0 /b', '  12  11  100  1.0 /c'].join('\n'),
    )

    expect(summarizeTree(rows, 10).total.processes).toBe(3)
  })
})

describe('usage domain, service', () => {
  const sample = usage(part(1, 100, 1), part(1, 100, 1), part(1, 100, 1))

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('samples at once and then every interval while watched, and stops when not', async () => {
    const take = vi.fn(async () => sample)
    const publish = vi.fn()
    const service = createUsageService({ sample: take, publish, intervalMs: 2000 })

    service.watch(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(publish).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4000)
    expect(publish).toHaveBeenCalledTimes(3)
    expect(publish).toHaveBeenLastCalledWith(sample)

    service.watch(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(take).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('samples every five seconds while the popover is closed, and every two with it open (IDE-181)', async () => {
    const take = vi.fn<(detailed: boolean) => Promise<AppUsage>>(async () => sample)
    const service = createUsageService({
      sample: take,
      publish: vi.fn(),
      intervalMs: 2000,
      idleIntervalMs: 5000,
    })

    service.watch(true)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(take.mock.calls).toEqual([[false], [false], [false]])

    // Opening it samples at once, with the details, and goes on at the quick pace.
    service.detail(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(take).toHaveBeenCalledTimes(4)
    expect(take).toHaveBeenLastCalledWith(true)
    await vi.advanceTimersByTimeAsync(4000)
    expect(take).toHaveBeenCalledTimes(6)

    service.detail(false)
    take.mockClear()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(take).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(1)
    service.dispose()
  })

  it('does not sample for an open popover while nobody is watching', async () => {
    const take = vi.fn(async () => sample)
    const service = createUsageService({ sample: take, publish: vi.fn(), intervalMs: 2000 })

    service.detail(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(take).not.toHaveBeenCalled()

    service.watch(true)
    expect(take).toHaveBeenCalledWith(true)
    service.dispose()
  })

  it('runs one timer however often it is told to watch', async () => {
    const take = vi.fn(async () => sample)
    const service = createUsageService({ sample: take, publish: vi.fn(), intervalMs: 2000 })

    service.watch(true)
    service.watch(true)
    await vi.advanceTimersByTimeAsync(2000)

    expect(take).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('does not start a sample while the last one is still running', async () => {
    let finish: (value: AppUsage) => void = () => {}
    const take = vi.fn(() => new Promise<AppUsage>((resolve) => (finish = resolve)))
    const publish = vi.fn()
    const service = createUsageService({ sample: take, publish, intervalMs: 2000 })

    service.watch(true)
    await vi.advanceTimersByTimeAsync(6000)
    expect(take).toHaveBeenCalledTimes(1)

    finish(sample)
    await vi.advanceTimersByTimeAsync(0)
    expect(publish).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(take).toHaveBeenCalledTimes(2)
  })

  it('drops a sample that arrives after watching has stopped, and one that failed', async () => {
    let finish: (value: AppUsage | null) => void = () => {}
    const take = vi.fn(() => new Promise<AppUsage | null>((resolve) => (finish = resolve)))
    const publish = vi.fn()
    const service = createUsageService({ sample: take, publish, intervalMs: 2000 })

    service.watch(true)
    service.watch(false)
    finish(sample)
    await vi.advanceTimersByTimeAsync(0)
    expect(publish).not.toHaveBeenCalled()

    service.watch(true)
    finish(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(publish).not.toHaveBeenCalled()

    // Control: the next good sample does arrive.
    await vi.advanceTimersByTimeAsync(2000)
    finish(sample)
    await vi.advanceTimersByTimeAsync(0)
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('stops for good when disposed', async () => {
    const take = vi.fn(async () => sample)
    const service = createUsageService({ sample: take, publish: vi.fn(), intervalMs: 2000 })

    service.watch(true)
    service.dispose()
    service.watch(true)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(take).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('usage domain, formatting', () => {
  it('shows megabytes below 1024 and gigabytes with one decimal from there', () => {
    expect(formatMemory(0)).toBe('0 MB')
    expect(formatMemory(412 * MB)).toBe('412 MB')
    expect(formatMemory(1023 * MB)).toBe('1023 MB')
    expect(formatMemory(1024 * MB)).toBe('1,0 GB')
    expect(formatMemory(1.46 * 1024 * MB)).toBe('1,5 GB')
    expect(formatMemory(12 * 1024 * MB)).toBe('12,0 GB')
  })

  it('does not round 1023.7 MB up to a megabyte number that would be a gigabyte', () => {
    expect(formatMemory(1023.7 * MB)).toBe('1,0 GB')
  })

  it('rounds the CPU to whole percent', () => {
    expect(formatCpu(0.2)).toBe('0 %')
    expect(formatCpu(3.4)).toBe('3 %')
    expect(formatCpu(128.6)).toBe('129 %')
  })

  it('joins both into the label of the status bar', () => {
    expect(usageLabel(part(5, 412, 3.2))).toBe('412 MB · 3 % CPU')
  })

  it('says under the numbers what the memory is: the footprint of the Activity Monitor, or the resident size', () => {
    expect(memoryFootnote('footprint')).toContain('Aktivitätsanzeige')
    expect(memoryFootnote('footprint')).not.toContain('mehrfach')
    expect(memoryFootnote('rss')).toContain('mehrfach')
    expect(memoryFootnote('rss')).not.toContain('Aktivitätsanzeige')
  })

  it('names the split in the tooltip, with singular and plural of processes', () => {
    const text = usageTooltip(usage(part(1, 180, 1), part(4, 300, 2), part(1, 1500, 10)))

    expect(text.split('\n')).toEqual([
      'Ganze App: 6 Prozesse, 1,9 GB · 13 % CPU',
      'Hauptprozess: 180 MB · 1 % CPU',
      'Fenster und Dienste: 4 Prozesse, 300 MB · 2 % CPU',
      'Terminals und Programme: 1 Prozess, 1,5 GB · 10 % CPU',
    ])
  })
})

describe('usage domain, store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  function stub(hidden = false) {
    const watch = vi.fn()
    const detail = vi.fn()
    const unsubscribe = vi.fn()
    let push: (usage: AppUsage) => void = () => {}
    let visibility: () => void = () => {}
    const doc = {
      hidden,
      addEventListener: vi.fn((_type: string, listener: () => void) => (visibility = listener)),
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal('window', {
      endurance: {
        usage: {
          watch,
          detail,
          onChanged: (listener: (usage: AppUsage) => void) => {
            push = listener
            return unsubscribe
          },
        },
      },
    })
    vi.stubGlobal('document', doc)
    return {
      watch,
      detail,
      unsubscribe,
      doc,
      push: (value: AppUsage) => push(value),
      setHidden: (value: boolean) => {
        doc.hidden = value
        visibility()
      },
    }
  }

  it('asks for samples while the page is visible and keeps the latest one', () => {
    const bridge = stub()
    const store = useUsageStore()
    const sample = usage(part(1, 1, 1), part(1, 1, 1), part(1, 1, 1))

    store.start()
    expect(bridge.watch).toHaveBeenLastCalledWith(true)
    expect(store.usage).toBeNull()

    bridge.push(sample)
    expect(store.usage).toEqual(sample)
  })

  it('tells the main process when the popover with the details is open (IDE-181)', () => {
    const bridge = stub()
    const store = useUsageStore()
    store.start()

    store.showDetail(true)
    expect(bridge.detail).toHaveBeenLastCalledWith(true)
    store.showDetail(false)
    expect(bridge.detail).toHaveBeenLastCalledWith(false)

    store.showDetail(true)
    store.stop()
    expect(bridge.detail).toHaveBeenLastCalledWith(false)
  })

  it('keeps the samples of the last ten minutes, stamped with the time they arrived', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000_000)
      const bridge = stub()
      const store = useUsageStore()
      store.start()

      bridge.push(usage(part(1, 100, 1), part(1, 200, 2), part(1, 50, 3)))
      vi.setSystemTime(1_002_000)
      bridge.push(usage(part(1, 110, 1), part(1, 210, 2), part(1, 60, 3)))

      expect(store.history.map((entry) => entry.at)).toEqual([1_000_000, 1_002_000])
      expect(store.history[1]).toEqual({
        at: 1_002_000,
        main: 110 * MB,
        electron: 210 * MB,
        programs: 60 * MB,
        total: 380 * MB,
        cpu: 6,
      })

      // Eleven minutes later, the first two are out of the window.
      vi.setSystemTime(1_002_000 + 11 * 60_000)
      bridge.push(usage(part(1, 1, 1), part(1, 1, 1), part(1, 1, 1)))
      expect(store.history.map((entry) => entry.at)).toEqual([1_002_000 + 11 * 60_000])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not ask while the page is hidden, and follows the page when it comes back', () => {
    const bridge = stub(true)
    const store = useUsageStore()

    store.start()
    expect(bridge.watch).toHaveBeenLastCalledWith(false)

    bridge.setHidden(false)
    expect(bridge.watch).toHaveBeenLastCalledWith(true)
    bridge.setHidden(true)
    expect(bridge.watch).toHaveBeenLastCalledWith(false)
  })

  it('stops asking and listening when stopped, and starts only once', () => {
    const bridge = stub()
    const store = useUsageStore()

    store.start()
    store.start()
    expect(bridge.doc.addEventListener).toHaveBeenCalledTimes(1)

    store.stop()
    expect(bridge.watch).toHaveBeenLastCalledWith(false)
    expect(bridge.unsubscribe).toHaveBeenCalledTimes(1)
    expect(bridge.doc.removeEventListener).toHaveBeenCalledTimes(1)
  })
})
