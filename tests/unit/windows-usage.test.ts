import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderSize } from '../../src/main/git/folder-size'
import { processName } from '../../src/main/usage/names'
import { windowsSources } from '../../src/main/usage/windows'

const listed = (cpuTime: number): string =>
  JSON.stringify([
    {
      ProcessId: 10,
      ParentProcessId: 1,
      WorkingSetSize: 2_048_000,
      KernelModeTime: cpuTime,
      UserModeTime: 0,
      Name: 'Endurance.exe',
      CommandLine: '"C:\\app\\Endurance.exe"',
    },
    // A process that Windows gives no command line of.
    { ProcessId: 11, ParentProcessId: 10, WorkingSetSize: 1024, KernelModeTime: 0, UserModeTime: 0, Name: 'x.exe', CommandLine: null },
  ])

// The PowerShell of the system, with the few variables that it is given (IDE-142).
describe.runIf(process.platform === 'win32')('the process table of a real Windows', () => {
  it('has this process in it, with its command line and its memory', { timeout: 30_000 }, async () => {
    const table = await windowsSources().readTable()

    const own = table?.rows.find(({ pid }) => pid === process.pid)
    expect(own?.command).toContain('node')
    expect(own?.rssKb).toBeGreaterThan(1000)
  })
})

describe('the name of a process on Windows', () => {
  const names = (...commands: string[]): string[] => commands.map((command) => processName(command, false))

  it('is the program without its folder and ending, also with spaces and quotes', () => {
    expect(
      names(
        '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo',
        'C:\\Program Files\\Git\\cmd\\git.exe status',
        '\\??\\C:\\Windows\\system32\\conhost.exe 0x4',
        'C:\\WINDOWS\\System32\\CMD.EXE /d /s /c "pnpm dev"',
        'rg.exe',
      ),
    ).toEqual(['pwsh', 'git', 'conhost', 'CMD', 'rg'])
  })

  it('tells a Claude session, as a program and as a script of node', () => {
    expect(
      names(
        '"C:\\Users\\a b\\.local\\bin\\claude.exe" --resume 1',
        'Claude.EXE',
        '"C:\\Program Files\\nodejs\\node.exe" "C:\\x\\node_modules\\@anthropic-ai\\claude-code\\cli.js"',
      ),
    ).toEqual(['Claude-Sitzung', 'Claude-Sitzung', 'Claude-Sitzung'])
  })

  it('names a node program by its script', () => {
    expect(
      names(
        '"C:\\Program Files\\nodejs\\node.exe" "C:\\x y\\server.js" --port 1',
        'C:\\nodejs\\node.exe --inspect C:\\x\\server.js',
        'node  node_modules\\vite\\bin\\vite.js',
        '"node" "C:\\a\\typescript-language-server\\lib\\cli.mjs"',
        '"C:\\nodejs\\node.exe"',
      ),
    ).toEqual([
      'node (server.js)',
      'node (server.js)',
      'node (vite.js)',
      'node (typescript-language-server)',
      'node',
    ])
  })

  it('names what the binary of the app runs: a language server, or one of its helpers', () => {
    const binary = '"C:\\Users\\a b\\AppData\\Local\\Programs\\Endurance\\Endurance.exe"'

    expect(
      names(
        `${binary} "C:\\a b\\vtsls.js" --stdio`,
        `${binary} --type=renderer --lang=de`,
        binary,
        // Another Electron app that is being worked on.
        'C:\\other\\electron.exe .',
      ),
    ).toEqual(['node (vtsls.js)', 'Fenster (Renderer)', 'Endurance', 'electron'])
  })
})

describe('the process table on Windows', () => {
  it('gives memory, command and, from the second reading on, the share of the CPU', async () => {
    let time = 0
    let cpuTime = 0
    const sources = windowsSources({ read: async () => ({ stdout: listed(cpuTime), pid: 99 }), now: () => time })

    const first = await sources.readTable()
    expect(first).toEqual({
      readerPid: 99,
      rows: [
        { pid: 10, ppid: 1, rssKb: 2000, cpuPercent: 0, command: '"C:\\app\\Endurance.exe"' },
        { pid: 11, ppid: 10, rssKb: 1, cpuPercent: 0, command: 'x.exe' },
      ],
    })

    // 2.5 s of one core within 10 s; the times are counted in steps of 100 ns.
    time = 10_000
    cpuTime = 25_000_000
    expect((await sources.readTable())?.rows[0]?.cpuPercent).toBe(25)
  })

  it('asks PowerShell only now and then, since that takes about a second', async () => {
    let time = 0
    let reads = 0
    const sources = windowsSources({
      read: async () => {
        reads += 1
        return { stdout: listed(0), pid: 99 }
      },
      now: () => time,
    })

    for (time = 0; time <= 8000; time += 2000) await sources.readTable()
    expect(reads).toBe(1)
    time = 10_000
    await sources.readTable()
    expect(reads).toBe(2)
  })
})

describe('the size of a folder without du', () => {
  let box: string
  beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), 'endurance-size-'))
    mkdirSync(join(box, 'folder/deep'), { recursive: true })
    mkdirSync(join(box, 'outside'))
    writeFileSync(join(box, 'folder/a'), 'x'.repeat(100))
    writeFileSync(join(box, 'folder/deep/b'), 'x'.repeat(20))
    writeFileSync(join(box, 'outside/big'), 'x'.repeat(5000))
    symlinkSync(join(box, 'outside'), join(box, 'folder/link'), 'junction')
  })
  afterEach(() => rmSync(box, { recursive: true, force: true }))

  const signal = new AbortController().signal

  it('adds up the files, without following links', async () => {
    await expect(folderSize(join(box, 'folder'), { signal, timeoutMs: 10_000 })).resolves.toBe(120)
  })

  it('gives up after its time, and says nothing once aborted', async () => {
    await expect(folderSize(join(box, 'folder'), { signal, timeoutMs: -1 })).resolves.toBe('timeout')
    await expect(folderSize(join(box, 'folder'), { signal: AbortSignal.abort(), timeoutMs: 10_000 })).resolves.toBeNull()
  })
})
