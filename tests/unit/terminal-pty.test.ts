// The PTY service with real pseudo-terminals. zsh runs without any startup file (-f), so nothing
// of the user's profile or history is involved.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node-pty'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { systemProcesses } from '../../src/main/terminal/processes'
import {
  createPtyService,
  type PtyExit,
  type PtyService,
  type SpawnPty,
  type PtySession,
  type PtySpec,
} from '../../src/main/terminal/pty-service'
import { onWindows } from './mac-only'

let folder: string
let service: PtyService
/** Processes that a test saw; whatever it does, none of them stays behind. */
const seen = new Set<number>()

beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-pty-')))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

function createService(): PtyService {
  service = createPtyService({ spawn, processes: systemProcesses, graceMs: 400 })
  return service
}
afterEach(async () => {
  await service.killAll()
  for (const pid of seen) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone, as it should be.
    }
  }
  seen.clear()
})

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const wait = { timeout: 4000, interval: 20 }

interface Run {
  session: PtySession
  output(): string
  /** The first group of the first match, once the output has it. */
  waitFor(pattern: RegExp): Promise<string>
  ended(): Promise<PtyExit>
}

function run(file: string, args: string[], over: Partial<PtySpec> = {}): Run {
  const session = service.spawn({
    owner: 'a',
    file,
    args,
    cwd: folder,
    env: { PATH: '/usr/bin:/bin', HOME: folder, ZDOTDIR: folder, TERM: 'xterm-256color' },
    size: { cols: 80, rows: 24 },
    ...over,
  })
  if (session.pid > 0) seen.add(session.pid)
  let output = ''
  session.onData((data) => (output += data))
  const exit = new Promise<PtyExit>((resolve) => session.onExit(resolve))
  return {
    session,
    output: () => output,
    async waitFor(pattern) {
      await vi.waitFor(() => expect(output).toMatch(pattern), wait)
      return pattern.exec(output)?.[1] ?? ''
    },
    async ended() {
      await vi.waitFor(() => expect(session.exit).not.toBeNull(), wait)
      return exit
    },
  }
}

const shell = (over: Partial<PtySpec> = {}): Run => run('/bin/zsh', ['-f', '-i'], over)

/** A process id that a command in the terminal prints as `NAME=<pid>`. */
async function pidFrom(terminal: Run, name: string): Promise<number> {
  const pid = Number(await terminal.waitFor(new RegExp(`${name}=(\\d+)`)))
  seen.add(pid)
  return pid
}

// Everything here starts zsh or sh and /usr/bin/yes, and ends them with process groups and signals.
const describePosix = describe.skipIf(onWindows)
describePosix('PTY service (not on Windows: needs zsh, sh, process groups and signals)', { timeout: 30_000 }, () => {
  it('runs a program in its folder and reports output and exit code', async () => {
    createService()
    const terminal = run('/bin/sh', ['-c', 'pwd; test -t 0 && echo on-a-terminal; exit 3'])

    await expect(terminal.ended()).resolves.toEqual({ exitCode: 3, signal: null })
    expect(terminal.output()).toBe(`${folder}\r\non-a-terminal\r\n`)
    expect(service.running()).toEqual([])
    const late = vi.fn()
    terminal.session.onExit(late)
    expect(late).toHaveBeenCalledExactlyOnceWith({ exitCode: 3, signal: null })
  })

  it('delivers all output of a program that ends right away', async () => {
    createService()
    const terminal = run('/bin/sh', ['-c', 'seq 1 20000; echo the-end'])

    await terminal.ended()

    expect(terminal.output()).toContain('\r\n20000\r\nthe-end\r\n')
  })

  it('writes to the program and gives it the size of the terminal', async () => {
    createService()
    const terminal = shell({ size: { cols: 91, rows: 17 } })

    terminal.session.write('echo "size=$(stty size)"\r')
    await expect(terminal.waitFor(/size=(\d+ \d+)/)).resolves.toBe('17 91')
    terminal.session.resize({ cols: 120, rows: 33 })
    terminal.session.write('echo "then=$(stty size)"\r')

    await expect(terminal.waitFor(/then=(\d+ \d+)/)).resolves.toBe('33 120')
  })

  it('ignores writing and resizing once the program has ended', async () => {
    createService()
    const terminal = run('/bin/sh', ['-c', 'exit 0'])
    await terminal.ended()
    const failed = vi.spyOn(console, 'error')

    expect(() => {
      terminal.session.write('x')
      terminal.session.resize({ cols: 10, rows: 10 })
      terminal.session.pause()
      terminal.session.resume()
    }).not.toThrow()
    await expect(terminal.session.kill()).resolves.toBeUndefined()
    expect(failed).not.toHaveBeenCalled()
    failed.mockRestore()
  })

  it('holds a flood back while paused', async () => {
    createService()
    const terminal = run('/usr/bin/yes', [])
    let received = 0
    terminal.session.onData((data) => (received += data.length))
    await vi.waitFor(() => expect(received).toBeGreaterThan(100_000), wait)

    terminal.session.pause()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const atPause = received
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(received - atPause).toBe(0)

    terminal.session.resume()
    await vi.waitFor(() => expect(received).toBeGreaterThan(atPause), wait)
    // A paused program has to be endable too.
    terminal.session.pause()
    await terminal.session.kill()
    expect(terminal.session.exit).not.toBeNull()
  })

  it('names the jobs in the foreground', async () => {
    createService()
    const idle = shell()
    const busy = shell()
    await idle.waitFor(/%/)
    busy.session.write('sleep 300\r')

    await vi.waitFor(
      async () => expect(await service.foregroundJobs([idle.session, busy.session])).toEqual(['sleep']),
      wait,
    )
    expect(service.foregroundJobsNow([idle.session, busy.session])).toEqual(['sleep'])
    busy.session.write('\x03')
    await vi.waitFor(async () => expect(await service.foregroundJobs([busy.session])).toEqual([]), wait)
  })

  // IDE-179: each read of the process table used to run on its own and block the app meanwhile.
  it('reads the process table once, and without blocking, for all terminals that end together', async () => {
    const list = vi.fn(() => systemProcesses.list())
    service = createPtyService({
      spawn,
      processes: { ...systemProcesses, list },
      graceMs: 400,
    })
    const terminals = Array.from({ length: 10 }, () => run('/bin/sleep', ['300']))

    await service.killAll()

    expect(terminals.map(({ session }) => session.exit !== null)).toEqual(Array(10).fill(true))
    expect(list).toHaveBeenCalledTimes(1)
    // Not the answer itself: the read returns while the table is still being read.
    expect(list.mock.results[0]?.value).toBeInstanceOf(Promise)
  })

  it('ends the shell, the job in front and the jobs in the background', async () => {
    createService()
    const terminal = shell()
    terminal.session.write("sh -c 'echo BACK=$$; exec sleep 301' &\r")
    const background = await pidFrom(terminal, 'BACK')
    terminal.session.write("sh -c 'sleep 302 & echo CHILD=$!; echo FRONT=$$; wait'\r")
    const front = await pidFrom(terminal, 'FRONT')
    const child = await pidFrom(terminal, 'CHILD')
    const pids = [terminal.session.pid, background, front, child]
    expect(pids.map(isAlive)).toEqual([true, true, true, true])

    await terminal.session.kill()

    expect(terminal.session.exit).not.toBeNull()
    await vi.waitFor(() => expect(pids.map(isAlive)).toEqual([false, false, false, false]), wait)
    expect(service.running()).toEqual([])
  })

  it('kills a job in front that ignores the hangup', async () => {
    createService()
    const terminal = shell()
    terminal.session.write(`sh -c 'trap "" HUP TERM; echo STUBBORN=$$; exec sleep 303'\r`)
    const stubborn = await pidFrom(terminal, 'STUBBORN')

    await terminal.session.kill()

    await vi.waitFor(() => expect(isAlive(stubborn)).toBe(false), wait)
    expect(isAlive(terminal.session.pid)).toBe(false)
  })

  it('kills a program that ignores the hangup', async () => {
    createService()
    const terminal = run('/bin/sh', ['-c', 'trap "" HUP; echo ready; while :; do sleep 1; done'])
    await terminal.waitFor(/ready/)

    await terminal.session.kill()

    expect(terminal.session.exit).toEqual({ exitCode: 0, signal: 9 })
  })

  it('gives a program with a longer grace the time to wrap up after the hangup', async () => {
    createService()
    // Like claude, which saves and runs its hooks first; longer than the service allows others.
    const script = 'trap "sleep 1; exit 7" HUP; echo ready; while :; do sleep 0.1; done'
    const terminal = run('/bin/sh', ['-c', script], { graceMs: 5000 })
    await terminal.waitFor(/ready/)

    await terminal.session.kill()

    expect(terminal.session.exit).toEqual({ exitCode: 7, signal: null })
  })

  it('ends a stopped job', async () => {
    createService()
    const terminal = shell()
    terminal.session.write("sh -c 'echo STOPPED=$$; exec sleep 304'\r")
    const stopped = await pidFrom(terminal, 'STOPPED')
    terminal.session.write('\x1a')
    await terminal.waitFor(/suspended/)

    await terminal.session.kill()

    await vi.waitFor(() => expect(isAlive(stopped)).toBe(false), wait)
  })

  it('leaves a process that detached itself from the terminal alone', async () => {
    createService()
    // A session of its own and no parent left in the terminal, as a daemon has it.
    const script = join(folder, 'daemon.py')
    writeFileSync(
      script,
      [
        'import os, sys, time',
        'if os.fork(): sys.exit()',
        'os.setsid()',
        'print("DAEMON=%d" % os.getpid(), flush=True)',
        'time.sleep(30)',
      ].join('\n'),
    )
    const terminal = shell()
    terminal.session.write(`/usr/bin/python3 -I ${script}\r`)
    const daemon = await pidFrom(terminal, 'DAEMON')

    await terminal.session.kill()

    expect(isAlive(daemon)).toBe(true)
  })

  it('ends the terminals of one owner, or all', async () => {
    createService()
    const first = shell({ owner: 'a' })
    const second = shell({ owner: 'a' })
    const other = shell({ owner: 'b' })
    expect(service.running()).toHaveLength(3)
    expect(service.running('a')).toEqual([first.session, second.session])

    await service.killOwner('a')

    expect(service.running()).toEqual([other.session])
    expect(isAlive(first.session.pid)).toBe(false)
    expect(isAlive(second.session.pid)).toBe(false)
    expect(isAlive(other.session.pid)).toBe(true)
    await service.killAll()
    expect(isAlive(other.session.pid)).toBe(false)
  })

  it('lets main-process code watch output and exit, and stop watching', async () => {
    createService()
    const terminal = shell()
    const kept: string[] = []
    const dropped = vi.fn()
    const stop = terminal.session.onData(dropped)
    stop()
    terminal.session.onData(() => {
      throw new Error('a broken listener')
    })
    terminal.session.onData((data) => kept.push(data))
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})

    terminal.session.write('echo seen-$((40+2)); exit\r')
    await terminal.ended()

    expect(kept.join('')).toContain('seen-42')
    expect(dropped).not.toHaveBeenCalled()
    expect(reported).toHaveBeenCalled()
    reported.mockRestore()
  })
})

// IDE-134: a bare name such as `pnpm` is looked up by the PATH of the terminal, which node-pty
// would do by itself, but also in the relative entries of it, that is, in the project.
describe.skipIf(onWindows)('starting a program by its bare name', () => {
  function stubbed(): { service: PtyService; started: string[] } {
    const started: string[] = []
    const stub: SpawnPty = (file) => {
      started.push(file)
      throw new Error('stopped here')
    }
    service = createPtyService({ spawn: stub, processes: systemProcesses, platform: 'linux' })
    return { service, started }
  }
  const spec = (path: string): PtySpec => ({
    owner: 'a',
    file: 'pnpm',
    args: ['run', 'dev'],
    cwd: folder,
    env: { PATH: path },
    size: { cols: 80, rows: 24 },
  })

  it('starts the one of an absolute folder, not one of a relative entry', () => {
    mkdirSync(join(folder, 'bin'), { recursive: true })
    mkdirSync(join(folder, 'tools'), { recursive: true })
    writeFileSync(join(folder, 'bin', 'pnpm'), '', { mode: 0o755 })
    writeFileSync(join(folder, 'tools', 'pnpm'), '', { mode: 0o755 })
    const { service: own, started } = stubbed()

    expect(() => own.spawn(spec(`bin:.:${join(folder, 'tools')}`))).toThrow('stopped here')

    expect(started).toEqual([join(folder, 'tools', 'pnpm')])
  })

  it('does not start anything if the PATH has only relative entries', () => {
    const { service: own, started } = stubbed()

    expect(() => own.spawn(spec('bin:.'))).toThrow('File not found: pnpm')

    expect(started).toEqual([])
  })
})
