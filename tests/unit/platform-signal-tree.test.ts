import { afterEach, describe, expect, it, vi } from 'vitest'

// IDE-179: taskkill is started, and not waited for: the app stands still while it runs.
const calls = vi.hoisted(() => ({
  sync: [] as string[],
  async: [] as string[][],
  /** The environment each call was given; `undefined` would mean all of the app's own. */
  environments: [] as (Record<string, string | undefined> | undefined)[],
}))
vi.mock('node:child_process', () => ({
  execFileSync: (file: string, _args: string[], options?: { env?: Record<string, string> }) => {
    calls.sync.push(file)
    calls.environments.push(options?.env)
  },
  execFile: (file: string, args: string[], options?: { env?: Record<string, string> }) => {
    calls.async.push([file, ...args])
    calls.environments.push(options?.env)
  },
}))

afterEach(() => {
  calls.sync.length = 0
  calls.async.length = 0
  calls.environments.length = 0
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

describe('the environment of the tools that Windows brings along (IDE-142)', () => {
  it('keeps the system variables, whatever their case, and drops what a launcher left', async () => {
    const { windowsToolEnvironment } = await import('../../src/main/platform')

    expect(
      windowsToolEnvironment({
        SystemRoot: 'C:\\Win',
        Path: 'C:\\Win\\System32',
        TEMP: 'C:\\Temp',
        NODE_OPTIONS: '--require x.js',
        ELECTRON_RUN_AS_NODE: '1',
        GITHUB_TOKEN: 'secret',
        'ProgramFiles(x86)': 'C:\\PF86',
        PSModuleAnalysisCachePath: 'C:\\Cache',
        UNSET: undefined,
      }),
    ).toEqual({
      PSModuleAnalysisCachePath: 'C:\\Cache',
      SystemRoot: 'C:\\Win',
      Path: 'C:\\Win\\System32',
      TEMP: 'C:\\Temp',
      'ProgramFiles(x86)': 'C:\\PF86',
    })
  })

  it('gives taskkill that environment, not all of the app’s own', async () => {
    const { signalTree, signalTreeNow } = await import('../../src/main/platform')
    vi.stubEnv('SystemRoot', 'C:\\Win')
    vi.stubEnv('NODE_OPTIONS', '--require x.js')

    signalTree(1, 'SIGKILL', 'win32')
    signalTreeNow(2, 'SIGKILL', 'win32')

    expect(calls.environments).toHaveLength(2)
    for (const env of calls.environments) {
      expect(env).toBeDefined()
      // On Windows `process.env` keeps the spelling of the name that the system has (`SYSTEMROOT`),
      // and the name counts there in either case: look it up the way Windows does.
      const names = Object.keys(env ?? {}).map((name) => name.toLowerCase())
      const systemRoot = Object.entries(env ?? {}).find(([name]) => name.toLowerCase() === 'systemroot')
      expect(systemRoot?.[1]).toBe('C:\\Win')
      expect(names).not.toContain('node_options')
    }
  })
})
