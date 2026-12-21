import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { setMainLocale } from '../../src/main/i18n'
import { footprintArguments, parseFootprint } from '../../src/main/usage/footprint'
import { processName } from '../../src/main/usage/names'
import { parseProcessTable, summarizeTree } from '../../src/main/usage/processes'
import { createTreeSampler, systemSources } from '../../src/main/usage/sample'
import { onWindows } from './mac-only'

const MB = 1024 * 1024
const app = '/Applications/Endurance IDE.app/Contents'
const helper = (kind: string, args: string): string =>
  `${app}/Frameworks/Endurance IDE Helper${kind}.app/Contents/MacOS/Endurance IDE Helper${kind} ${args}`

describe('usage domain, process names', () => {
  it('calls the process that runs the app the main process', () => {
    expect(processName(`${app}/MacOS/Endurance IDE`, true)).toBe('Hauptprozess')
  })

  it('speaks the language of the app', () => {
    const utility = (subType: string): string =>
      helper('', `--type=utility --utility-sub-type=${subType}`)
    setMainLocale('en')
    try {
      expect(processName(`${app}/MacOS/Endurance IDE`, true)).toBe('Main process')
      expect(processName(helper(' (Renderer)', '--type=renderer'), false)).toBe('Window (renderer)')
      expect(processName(helper(' (GPU)', '--type=gpu-process'), false)).toBe('Graphics (GPU)')
      expect(processName(utility('network.mojom.NetworkService'), false)).toBe('Network service')
      expect(processName(utility('audio.mojom.AudioService'), false)).toBe('Service (audio)')
      expect(processName(helper('', '--type=utility'), false)).toBe('Service')
      expect(processName(helper('', '--type=broker'), false)).toBe('Service (broker)')
      expect(processName('claude', false)).toBe('Claude session')
      expect(processName('node /x/node_modules/@anthropic-ai/claude-code/cli.js', false)).toBe(
        'Claude session',
      )
      expect(processName('', false)).toBe('Process')
    } finally {
      setMainLocale('de')
    }
  })

  it('names a language server in a utility process by the server, as a program (IDE-140)', () => {
    const utility = helper('', '--type=utility --utility-sub-type=node.mojom.NodeService')
    const rows = parseProcessTable(
      [
        `  100     1 204800   2.0 ${app}/MacOS/Endurance IDE`,
        `  101   100 102400   1.0 ${utility}`,
        `  102   100 102400   1.0 ${utility}`,
      ].join('\n'),
    )

    const usage = summarizeTree(rows, 100, undefined, undefined, new Map([[102, 'typescript']]))

    const names = new Map(usage.processes.map(({ pid, name }) => [pid, name]))
    expect(names.get(101)).toBe('Dienst (node)')
    expect(names.get(102)).toBe('Sprachserver (typescript)')
    expect(usage.electron.processes).toBe(1)
    expect(usage.programs.processes).toBe(1)
  })

  it('tells Electron helpers apart by their type', () => {
    expect(processName(helper(' (Renderer)', '--type=renderer --lang=de'), false)).toBe(
      'Fenster (Renderer)',
    )
    expect(processName(helper(' (GPU)', '--type=gpu-process'), false)).toBe('Grafik (GPU)')
    expect(
      processName(
        helper('', '--type=utility --utility-sub-type=network.mojom.NetworkService'),
        false,
      ),
    ).toBe('Netzwerkdienst')
    expect(
      processName(helper('', '--type=utility --utility-sub-type=audio.mojom.AudioService'), false),
    ).toBe('Dienst (audio)')
    expect(processName(helper('', '--type=utility'), false)).toBe('Dienst')
    expect(processName(helper('', '--type=broker'), false)).toBe('Dienst (broker)')
  })

  it('calls a Claude session by the name of the program', () => {
    expect(processName('/Users/someone/.local/bin/claude --resume 4f1c', false)).toBe(
      'Claude-Sitzung',
    )
    expect(processName('claude', false)).toBe('Claude-Sitzung')
  })

  it('names a shell by the shell, with or without the dash of a login shell', () => {
    expect(processName('/bin/zsh -l -i', false)).toBe('zsh')
    expect(processName('-zsh', false)).toBe('zsh')
    expect(processName('/opt/homebrew/bin/fish', false)).toBe('fish')
  })

  it('names a node program by its script, and by the package for a script that says nothing', () => {
    expect(
      processName('node /Users/someone/dev/app/node_modules/@vtsls/language-server/bin/vtsls.js --stdio', false),
    ).toBe('node (vtsls.js)')
    expect(processName('node /Users/someone/dev/app/server.js --port 3000', false)).toBe(
      'node (server.js)',
    )
    expect(
      processName(
        '/usr/local/bin/node --max-old-space-size=4096 /x/node_modules/typescript-language-server/lib/cli.mjs --stdio',
        false,
      ),
    ).toBe('node (typescript-language-server)')
    // Electron's own binary running a script (ELECTRON_RUN_AS_NODE) has no type.
    expect(processName(helper('', '/x/node_modules/@vue/language-server/bin/vue-language-server.js'), false)).toBe(
      'node (vue-language-server.js)',
    )
  })

  it('names a script that the app binary itself runs by the script, not as the app (IDE-147)', () => {
    const script = '/Users/someone/dev/app/node_modules/@vtsls/language-server/bin/vtsls.js'
    // A language server runs through the main binary without a type, with ELECTRON_RUN_AS_NODE.
    expect(processName(`${app}/MacOS/Endurance IDE ${script} --stdio`, false)).toBe('node (vtsls.js)')
    expect(processName(`${app}/MacOS/Endurance IDE --max-old-space-size=4096 ${script}`, false)).toBe(
      'node (vtsls.js)',
    )
    expect(processName(`/opt/Endurance/endurance ${script} --stdio`, false)).toBe('node (vtsls.js)')
    expect(processName(`/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ${script}`, false)).toBe(
      'node (vtsls.js)',
    )
    // The binary without a script is still the app's own.
    expect(processName(`${app}/MacOS/Endurance IDE --flag`, false)).toBe('Endurance IDE')
    // A program that only has a script as an argument is not node.
    expect(processName('/usr/bin/git hash-object x.js', false)).toBe('git')
  })

  it('falls back to the name of the program, also when its path has spaces', () => {
    expect(processName('/usr/bin/git status --porcelain', false)).toBe('git')
    expect(processName('rg --json foo', false)).toBe('rg')
    expect(processName('/Applications/Some App.app/Contents/MacOS/Some App --flag', false)).toBe(
      'Some App',
    )
    expect(processName('', false)).toBe('Prozess')
  })
})

describe('usage domain, footprint', () => {
  // What `footprint -p 17102 -p 17105 -p 1 --noCategories -f bytes` prints; "-p 1" is read as a
  // name by footprint, which then lists every process with a 1 in its name.
  const output = [
    'Found process 1Password [2109] from partial name 1',
    '======================================================================',
    'Electron Helper (Renderer) [17105]: 64-bit    Footprint: 68879752 B (16384 bytes per page)',
    '======================================================================',
    '',
    'Auxiliary data:',
    '    phys_footprint: 68879752 B',
    '    phys_footprint_peak: 68879752 B',
    '',
    '======================================================================',
    'Electron [17102]: 64-bit    Footprint: 56477520 B (16384 bytes per page)',
    '======================================================================',
    '1Password [2109]: 64-bit    Footprint: 170559936 B (16384 bytes per page)',
    '======================================================================',
    'Summary Footprint: 363517616 B',
  ].join('\n')

  it('asks for every process by its pid, in bytes, without the table of categories', () => {
    expect(footprintArguments([17102, 17105])).toEqual([
      '-p',
      '17102',
      '-p',
      '17105',
      '--noCategories',
      '-f',
      'bytes',
    ])
  })

  it('reads the footprint of the processes asked for and nothing else', () => {
    const result = parseFootprint(output, new Set([17102, 17105, 4242]))

    expect(result).toEqual(
      new Map([
        [17105, 68879752],
        [17102, 56477520],
      ]),
    )
  })

  it('reads nothing from output that is not footprint output', () => {
    expect(parseFootprint('footprint: Unable to find any processes\n', new Set([1])).size).toBe(0)
  })
})

describe('usage domain, sampler', () => {
  const rows = parseProcessTable(
    [
      `  100     1 204800   2.0 ${app}/MacOS/Endurance IDE`,
      `  101   100 102400   1.0 /bin/zsh -l -i`,
      `  400   100   1024   0.0 /bin/ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=`,
    ].join('\n'),
  )
  const read = (...pids: number[]) => new Map(pids.map((pid) => [pid, 50 * MB]))

  function setup(footprints: (pids: readonly number[]) => Map<number, number> | null) {
    let time = 0
    const sources = {
      readTable: vi.fn(async () => ({ rows, readerPid: 400 })),
      readFootprints: vi.fn(async (pids: readonly number[]) => footprints(pids)),
    }
    const sample = createTreeSampler(sources, {
      rootPid: 100,
      footprintEveryMs: 10_000,
      now: () => time,
    })
    return { sources, sample, at: (ms: number) => (time = ms) }
  }

  it('reads the footprints of the app tree, without the ps that listed it, and uses them', async () => {
    const { sources, sample } = setup((pids) => read(...pids))

    const usage = await sample()

    expect(sources.readFootprints).toHaveBeenCalledWith([100, 101])
    expect(usage?.memoryBasis).toBe('footprint')
    expect(usage?.total.memoryBytes).toBe(100 * MB)
  })

  it('reads the footprints again only after ten seconds, and keeps them until then', async () => {
    const { sources, sample, at } = setup((pids) => read(...pids))

    await sample()
    at(2000)
    await sample()
    at(9999)
    await sample()
    expect(sources.readFootprints).toHaveBeenCalledTimes(1)
    expect(sources.readTable).toHaveBeenCalledTimes(3)

    at(10_000)
    await sample()
    expect(sources.readFootprints).toHaveBeenCalledTimes(2)
  })

  it('reads the footprints only once a minute while the popover is closed, and at once when it opens (IDE-181)', async () => {
    let time = 0
    const sources = {
      readTable: vi.fn(async () => ({ rows, readerPid: 400 })),
      readFootprints: vi.fn(async (pids: readonly number[]) => read(...pids)),
    }
    const sample = createTreeSampler(sources, {
      rootPid: 100,
      footprintEveryMs: 10_000,
      idleFootprintEveryMs: 60_000,
      now: () => time,
    })

    await sample(false)
    for (time = 5000; time < 60_000; time += 5000) await sample(false)
    expect(sources.readFootprints).toHaveBeenCalledTimes(1)
    expect(sources.readTable).toHaveBeenCalledTimes(12)

    // Open: the last reading is older than ten seconds.
    time = 60_000
    await sample(true)
    expect(sources.readFootprints).toHaveBeenCalledTimes(2)
    time = 65_000
    await sample(true)
    expect(sources.readFootprints).toHaveBeenCalledTimes(2)
    time = 70_000
    await sample(true)
    expect(sources.readFootprints).toHaveBeenCalledTimes(3)
  })

  it('stays on the resident size when footprint fails, and keeps what it had when it fails later', async () => {
    let fail = true
    const { sample, at } = setup((pids) => (fail ? null : read(...pids)))

    expect((await sample())?.memoryBasis).toBe('rss')

    fail = false
    at(10_000)
    expect((await sample())?.memoryBasis).toBe('footprint')

    fail = true
    at(20_000)
    const usage = await sample()
    expect(usage?.memoryBasis).toBe('footprint')
    expect(usage?.total.memoryBytes).toBe(100 * MB)
  })

  it('gives no sample when the table cannot be read', async () => {
    const sources = {
      readTable: async () => null,
      readFootprints: vi.fn(async () => new Map<number, number>()),
    }
    const sample = createTreeSampler(sources, { rootPid: 100, footprintEveryMs: 10_000 })

    expect(await sample()).toBeNull()
    expect(sources.readFootprints).not.toHaveBeenCalled()
  })
})

describe('usage domain, biggest processes', () => {
  // A main process (100), Electron's renderer and GPU process, a shell and a node program.
  const table = parseProcessTable(
    [
      `  100     1 204800   2.5 ${app}/MacOS/Endurance IDE`,
      `  101   100 307200  10.0 ${helper(' (Renderer)', '--type=renderer')}`,
      `  102   100  51200   0.5 ${helper(' (GPU)', '--type=gpu-process')}`,
      `  200   100  10240   0.0 /bin/zsh -l -i`,
      `  201   200  20480  12.5 node /Users/someone/dev/app/server.js --port 3000`,
      `  400   100   1024   0.0 /bin/ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=`,
    ].join('\n'),
  )

  it('lists the processes biggest first, with their names, and counts the rest as others', () => {
    const result = summarizeTree(table, 100, 400)

    expect(result.processes.map((entry) => [entry.pid, entry.name, entry.memoryBytes / MB])).toEqual([
      [101, 'Fenster (Renderer)', 300],
      [100, 'Hauptprozess', 200],
      [102, 'Grafik (GPU)', 50],
      [201, 'node (server.js)', 20],
      [200, 'zsh', 10],
    ])
    expect(result.processes[0]?.cpuPercent).toBe(10)
    expect(result.others).toEqual({ processes: 0, memoryBytes: 0, cpuPercent: 0 })
    expect(result.memoryBasis).toBe('rss')
  })

  it('uses the footprint where it is known, the resident size where it is not', () => {
    const footprints = new Map([
      [100, 150 * MB],
      [101, 180 * MB],
      [102, 400 * MB],
      [200, 3 * MB],
    ])
    const result = summarizeTree(table, 100, 400, footprints)

    expect(result.memoryBasis).toBe('footprint')
    expect(result.main.memoryBytes).toBe(150 * MB)
    expect(result.electron.memoryBytes).toBe(580 * MB)
    // 201 has no footprint yet: its 20 MB are the resident size.
    expect(result.programs.memoryBytes).toBe(23 * MB)
    expect(result.total.memoryBytes).toBe(753 * MB)
    expect(result.processes.map((entry) => entry.name)).toEqual([
      'Grafik (GPU)',
      'Fenster (Renderer)',
      'Hauptprozess',
      'node (server.js)',
      'zsh',
    ])
  })

  it('stays on the resident size throughout when the main process has no footprint', () => {
    const result = summarizeTree(table, 100, 400, new Map([[102, 400 * MB]]))

    expect(result.memoryBasis).toBe('rss')
    expect(result.total.memoryBytes).toBe(580 * MB)
  })

  it('lists eight and adds the rest up', () => {
    const lines = ['  100     1   5120   0.0 /usr/bin/root']
    for (let index = 1; index <= 10; index += 1) {
      lines.push(`  ${100 + index}   100 ${index * 10 * 1024}   1.0 /usr/bin/tool${index}`)
    }
    const result = summarizeTree(parseProcessTable(lines.join('\n')), 100)

    expect(result.processes).toHaveLength(8)
    expect(result.processes.map((entry) => entry.memoryBytes / MB)).toEqual([
      100, 90, 80, 70, 60, 50, 40, 30,
    ])
    // 20, 10 and the 5 MB of the root.
    expect(result.others).toEqual({ processes: 3, memoryBytes: 35 * MB, cpuPercent: 2 })
    expect(result.total.processes).toBe(11)
  })
})

// IDE-134: ps is started by its name; the working folder of the app is not where it is looked for.
describe.skipIf(onWindows)('usage domain, system sources (not on Windows: a fake ps that is a shell script)', () => {
  it('starts ps in the root folder, not in the folder the app was started from', async () => {
    const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-usage-')))
    try {
      const log = join(box, 'ps.cwd')
      const ps = join(box, 'ps')
      writeFileSync(ps, `#!/bin/sh\npwd > '${log}'\n`)
      chmodSync(ps, 0o755)

      await systemSources({ PATH: box }, 'linux').readTable()

      expect(readFileSync(log, 'utf8').trim()).toBe('/')
    } finally {
      rmSync(box, { recursive: true, force: true })
    }
  })
})
