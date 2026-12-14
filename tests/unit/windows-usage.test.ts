import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderSize } from '../../src/main/git/folder-size'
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
