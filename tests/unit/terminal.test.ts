import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  foregroundJob,
  parseProcessList,
  systemProcesses,
  terminalProcesses,
  type ProcessRow,
} from '../../src/main/terminal/processes'
import { createOutputPipe, type FlowLimits } from '../../src/main/terminal/output'
import { shellProgram, terminalEnvironment } from '../../src/main/terminal/programs'
import { closeQuestion, proceedResponse } from '../../src/main/terminal/questions'
import { onWindows } from './mac-only'

const row = (pid: number, over: Partial<ProcessRow> = {}): ProcessRow => ({
  pid,
  ppid: 1,
  pgid: pid,
  tpgid: 0,
  tty: '??',
  zombie: false,
  command: `/bin/p${pid}`,
  ...over,
})

describe('the process list', () => {
  it('reads what ps prints, also commands with spaces and ended processes', () => {
    const output = [
      '    1     0     1      0 ??       Ss   /sbin/launchd',
      '30605 28269 30605  30700 ttys011  Ss   -zsh',
      '30700 30605 30700  30700 ttys011  S+   /Applications/My App.app/Contents/MacOS/My App',
      '30701 30700 30700  30700 ttys011  Z+   (sleep)',
      '',
    ].join('\n')

    expect(parseProcessList(output)).toEqual([
      { pid: 1, ppid: 0, pgid: 1, tpgid: 0, tty: '??', zombie: false, command: '/sbin/launchd' },
      {
        pid: 30605,
        ppid: 28269,
        pgid: 30605,
        tpgid: 30700,
        tty: 'ttys011',
        zombie: false,
        command: '-zsh',
      },
      {
        pid: 30700,
        ppid: 30605,
        pgid: 30700,
        tpgid: 30700,
        tty: 'ttys011',
        zombie: false,
        command: '/Applications/My App.app/Contents/MacOS/My App',
      },
      {
        pid: 30701,
        ppid: 30700,
        pgid: 30700,
        tpgid: 30700,
        tty: 'ttys011',
        zombie: true,
        command: '(sleep)',
      },
    ])
  })

  const shell = row(100, { tty: 'ttys001', tpgid: 100 })

  it('takes the processes of the terminal and all descendants, and no others', () => {
    const rows = [
      row(1, { pgid: 1 }),
      shell,
      row(101, { ppid: 100, tty: 'ttys001' }),
      // Its parent is gone, but it is still on the terminal.
      row(102, { ppid: 1, tty: 'ttys001' }),
      // A child, and a grandchild, that left the terminal.
      row(103, { ppid: 101 }),
      row(104, { ppid: 103 }),
      row(200, { tty: 'ttys002' }),
      row(201, { ppid: 200 }),
      row(300),
    ]

    expect(terminalProcesses(rows, 100).map(({ pid }) => pid)).toEqual([100, 101, 102, 103, 104])
    expect(terminalProcesses(rows, 999)).toEqual([])
  })

  it('does not take every process without a terminal if the leader has none', () => {
    const rows = [row(100), row(101, { ppid: 100 }), row(200)]

    expect(terminalProcesses(rows, 100).map(({ pid }) => pid)).toEqual([100, 101])
  })

  // IDE-146. Real output of procps-ng 4.0.4 (debian:stable-slim, `docker run -t`), the columns of
  // `psArguments`: 129 and 130 each lead a session without a terminal, 134 is a zombie, 1 and
  // the last two are on pts/0.
  const linuxPs = [
    '      1       0       1       1 pts/0    Ss+  sh',
    '    129       1     129      -1 ?        Ss   sh',
    '    130       1     130      -1 ?        Ss   sleep',
    '    132     129     129      -1 ?        S    sleep',
    '    133     129     129      -1 ?        S    sleep',
    '    134     130     130      -1 ?        Z    sh',
    '    135       1       1       1 pts/0    R+   ps',
    '    136       1       1       1 pts/0    S+   head',
  ].join('\n')

  it('reads the ps of Linux, where "?" is the missing terminal', () => {
    const rows = parseProcessList(linuxPs)

    expect(rows.map(({ pid, tty, zombie }) => [pid, tty, zombie])).toEqual([
      [1, 'pts/0', false],
      [129, '?', false],
      [130, '?', false],
      [132, '?', false],
      [133, '?', false],
      [134, '?', true],
      [135, 'pts/0', false],
      [136, 'pts/0', false],
    ])
  })

  it('does not take the processes without a terminal of Linux for the terminal of a leader that has none', () => {
    const rows = parseProcessList(linuxPs)

    expect(terminalProcesses(rows, 129).map(({ pid }) => pid)).toEqual([129, 132, 133])
    // The shell has ended and node-pty has not said so yet: nothing but itself is left.
    expect(terminalProcesses(rows, 134).map(({ pid }) => pid)).toEqual([134])
    // With a terminal it still goes by that: 136 shares pts/0 with 135, though not its parent.
    expect(terminalProcesses(rows, 135).map(({ pid }) => pid)).toContain(136)
  })

  it('does not extend over the terminal of a zombie leader, whatever the terminal is called', () => {
    const rows = [
      row(100, { tty: 'ttys001', zombie: true }),
      row(101, { ppid: 100, tty: 'ttys001' }),
      row(200, { tty: 'ttys001' }),
    ]

    expect(terminalProcesses(rows, 100).map(({ pid }) => pid)).toEqual([100, 101])
  })

  it('names the job in the foreground', () => {
    const job = row(101, { ppid: 100, tty: 'ttys001', command: '/opt/homebrew/bin/pnpm' })
    const helper = row(102, { ppid: 101, pgid: 101, tty: 'ttys001', command: 'node' })

    expect(foregroundJob([row(100, { tty: 'ttys001', tpgid: 101 }), helper, job], 100)).toBe('pnpm')
    // The process that gave the group its number may be gone, for example in a pipe.
    expect(foregroundJob([row(100, { tpgid: 101 }), helper], 100)).toBe('node')
    expect(
      foregroundJob([row(100, { tpgid: 101 }), { ...job, command: '-bash' }], 100),
    ).toBe('bash')
  })

  it('reports no job while the first process is in front, or its group has ended', () => {
    expect(foregroundJob([shell], 100)).toBeNull()
    expect(foregroundJob([row(100, { tpgid: 101 })], 100)).toBeNull()
    expect(
      foregroundJob([row(100, { tpgid: 101 }), row(101, { zombie: true })], 100),
    ).toBeNull()
    expect(foregroundJob([row(100, { tpgid: 0 })], 100)).toBeNull()
    expect(foregroundJob([], 100)).toBeNull()
  })

  it.skipIf(onWindows)('reads the processes of this Mac (not on Windows: it runs /bin/ps)', async () => {
    const own = (await systemProcesses.list()).find(({ pid }) => pid === process.pid)

    expect(own?.ppid).toBe(process.ppid)
    // The same table, read with the app waiting.
    expect(systemProcesses.listNow().find(({ pid }) => pid === process.pid)?.ppid).toBe(process.ppid)
    expect(systemProcesses.signal(process.pid, 0)).toBe(true)
    expect(systemProcesses.signal(2 ** 22, 0)).toBe(false)
  })
})

describe('output to the UI', () => {
  const limits: FlowLimits = { pauseAbove: 100, resumeBelow: 40, pieceSize: 50, delayMs: 4 }

  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function setup() {
    const target = { send: vi.fn<(data: string) => void>(), pause: vi.fn(), resume: vi.fn() }
    return { target, pipe: createOutputPipe(target, limits) }
  }

  it('collects small output into one piece', () => {
    const { target, pipe } = setup()

    pipe.push('a')
    pipe.push('b')
    expect(target.send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(4)

    expect(target.send.mock.calls).toEqual([['ab']])
    vi.advanceTimersByTime(100)
    expect(target.send).toHaveBeenCalledOnce()
  })

  it('sends a full piece at once, and what is waiting when asked', () => {
    const { target, pipe } = setup()

    pipe.push('x'.repeat(50))
    expect(target.send.mock.calls).toEqual([['x'.repeat(50)]])
    pipe.push('y')
    pipe.flush()
    pipe.flush()

    expect(target.send.mock.calls).toEqual([['x'.repeat(50)], ['y']])
  })

  it('pauses the program while the UI is behind, and goes on once it has caught up', () => {
    const { target, pipe } = setup()

    pipe.push('x'.repeat(100))
    expect(target.pause).not.toHaveBeenCalled()
    pipe.push('x')
    expect(target.pause).toHaveBeenCalledOnce()
    pipe.push('x')
    expect(target.pause).toHaveBeenCalledOnce()
    pipe.flush()

    // 102 are on their way; 40 or more left is not caught up yet.
    pipe.acknowledge(62)
    expect(target.resume).not.toHaveBeenCalled()
    pipe.acknowledge(1)
    expect(target.resume).toHaveBeenCalledOnce()
    pipe.acknowledge(39)
    expect(target.resume).toHaveBeenCalledOnce()
  })

  it('counts output that waits to be sent as not processed', () => {
    const { target, pipe } = setup()

    for (let piece = 0; piece < 4; piece++) pipe.push('x'.repeat(30))

    expect(target.pause).toHaveBeenCalledOnce()
  })

  it('does not let a wrong acknowledgement lift the limit later', () => {
    const { target, pipe } = setup()

    pipe.acknowledge(1_000_000)
    pipe.push('x'.repeat(101))

    expect(target.pause).toHaveBeenCalledOnce()
  })

  it('sends nothing any more once disposed', () => {
    const { target, pipe } = setup()
    pipe.push('a')

    pipe.dispose()
    pipe.push('b')
    pipe.flush()
    vi.advanceTimersByTime(100)

    expect(target.send).not.toHaveBeenCalled()
  })
})

describe('what runs in a terminal', () => {
  it('adds the variables of the terminal to those of the user', () => {
    const user = { PATH: '/usr/bin', LANG: 'de_DE.UTF-8' }

    expect(terminalEnvironment(user, '1.2.3')).toEqual({
      PATH: '/usr/bin',
      LANG: 'de_DE.UTF-8',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'Endurance',
      TERM_PROGRAM_VERSION: '1.2.3',
    })
    expect(user, 'the shared environment stays as it is').toEqual({
      PATH: '/usr/bin',
      LANG: 'de_DE.UTF-8',
    })
  })

  it('lets a program set more variables, also over those', () => {
    expect(
      terminalEnvironment({ A: 'user', B: 'user' }, '1', { B: 'program', COLORTERM: 'no' }),
    ).toMatchObject({ A: 'user', B: 'program', COLORTERM: 'no' })
  })

  it('runs the user’s shell as a login and interactive shell', () => {
    expect(shellProgram({ shell: '/bin/zsh' })).toEqual({
      file: '/bin/zsh',
      args: ['-l', '-i'],
      title: 'zsh',
    })
    expect(shellProgram({ shell: '/opt/homebrew/bin/fish' }).title).toBe('fish')
  })
})

describe('the questions before a running job ends', () => {
  it.each([
    [{ what: 'terminal' } as const, 'Terminal schließen?', 'Schließen'],
    [{ what: 'project', name: 'weather' } as const, '„weather“ schließen?', 'Schließen'],
    [{ what: 'quit', restoresOnStart: true } as const, 'Endurance beenden?', 'Beenden'],
    [{ what: 'reload' } as const, 'Fenster neu laden?', 'Neu laden'],
    [
      { what: 'update', restoresOnStart: true } as const,
      'Endurance für das Update neu starten?',
      'Neu starten',
    ],
  ])('asks for %o, and keeping things is the default', (closing, message, proceed) => {
    const question = closeQuestion(closing, { jobs: ['pnpm'], claude: [] })

    expect(question).toMatchObject({
      type: 'warning',
      message,
      detail: 'Im Terminal läuft noch „pnpm“. Der Prozess wird dabei beendet.',
      buttons: ['Abbrechen', proceed],
      defaultId: 0,
      cancelId: 0,
    })
    expect(question.buttons?.[proceedResponse]).toBe(proceed)
  })

  it('names every job', () => {
    expect(
      closeQuestion(
        { what: 'quit', restoresOnStart: true },
        { jobs: ['pnpm', 'vim', 'sleep'], claude: [] },
      ).detail,
    ).toBe(
      'In 3 Terminals laufen noch Prozesse: „pnpm“, „vim“, „sleep“. Sie werden dabei beendet.',
    )
  })
})
