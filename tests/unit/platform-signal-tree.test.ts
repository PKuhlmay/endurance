import { afterEach, describe, expect, it, vi } from 'vitest'

// IDE-179: taskkill is started, and not waited for: the app stands still while it runs.
const calls = vi.hoisted(() => ({ sync: [] as string[], async: [] as string[][] }))
vi.mock('node:child_process', () => ({
  execFileSync: (file: string) => void calls.sync.push(file),
  execFile: (file: string, args: string[]) => void calls.async.push([file, ...args]),
}))

afterEach(() => {
  calls.sync.length = 0
  calls.async.length = 0
  vi.unstubAllEnvs()
})

describe('ending a tree of processes on Windows, when the app quits', () => {
  it('waits for taskkill, as nothing may still hold the files that are removed next', async () => {
    const { signalTreeNow } = await import('../../src/main/platform')
    vi.stubEnv('SystemRoot', 'C:\\Win')

    signalTreeNow(4321, 'SIGKILL', 'win32')

    expect(calls.async).toEqual([])
    expect(calls.sync).toEqual(['C:\\Win\\System32\\taskkill.exe'])
  })
})

describe('ending a tree of processes on Windows', () => {
  it('starts taskkill for the whole tree without waiting for it', async () => {
    const { signalTree } = await import('../../src/main/platform')
    vi.stubEnv('SystemRoot', 'C:\\Win')

    signalTree(4321, 'SIGKILL', 'win32')

    expect(calls.sync).toEqual([])
    expect(calls.async).toEqual([['C:\\Win\\System32\\taskkill.exe', '/pid', '4321', '/t', '/f']])
  })
})
