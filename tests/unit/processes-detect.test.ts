// What the title bar lists as running (IDE-206): the process table, and what of it is a job.
import { describe, expect, it } from 'vitest'
import { findJobs } from '../../src/main/processes/detect'
import { displayName, parsePorts, parseTable } from '../../src/main/processes/table'
import type { RunningTerminal } from '../../src/main/terminal/host'

const terminal = (over: Partial<RunningTerminal>): RunningTerminal => ({
  id: 'terminal-1',
  projectId: 'weather',
  kind: 'shell',
  title: '',
  pid: 200,
  write: () => {},
  ...over,
})

// How Claude Code 2.1 runs a command: a shell of its own, in a process group of its own and
// without a terminal. What it starts by itself (MCP servers) stays in the group of claude.
const claudeShell = (command: string): string =>
  `/bin/zsh -c source /Users/someone/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB 2>/dev/null || true && eval '${command}' < /dev/null && pwd -P >| /tmp/claude-1a2b-cwd`

const table = (...lines: string[]): ReturnType<typeof parseTable> => parseTable(lines.join('\n'))

describe('processes domain, the process table', () => {
  it('reads every line of ps, with the time a process has run', () => {
    const rows = table(
      '  200   100   200   210 ttys001  Ss         05:07 -/bin/zsh -l -i',
      '  210   200   210   210 ttys001  S+   01-02:03:04 node /opt/homebrew/bin/pnpm dev',
      '  220     1   220     0 ??       Z       01:00:00 (node)',
      'not a line',
    )

    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      pid: 200,
      ppid: 100,
      pgid: 200,
      tpgid: 210,
      hasTerminal: true,
      zombie: false,
      elapsedMs: 307_000,
      command: '-/bin/zsh -l -i',
    })
    expect(rows[1]?.elapsedMs).toBe((((24 + 2) * 60 + 3) * 60 + 4) * 1000)
    expect(rows[2]).toMatchObject({ hasTerminal: false, zombie: true, elapsedMs: 3_600_000 })
  })

  it('takes the dash of Linux and its question mark for no terminal', () => {
    const rows = table(
      '  1 0 1 -1 ? S 00:01 init',
      '  2 0 2 -1 - S 00:01 other',
    )
    expect(rows.map((row) => row.hasTerminal)).toEqual([false, false])
  })

  it('reads the ports of lsof once per process, lowest first', () => {
    const ports = parsePorts(
      ['p210', 'f20', 'n*:5173', 'f21', 'n[::1]:5173', 'f22', 'n127.0.0.1:3000', 'p300', 'f3', 'nlocalhost:http', ''].join('\n'),
    )
    expect(ports.get(210)).toEqual([3000, 5173])
    expect(ports.get(300)).toBeUndefined()
  })
})

describe('processes domain, the name of a command', () => {
  it.each([
    ['/opt/homebrew/bin/pnpm dev', 'pnpm dev'],
    ['node /opt/homebrew/bin/pnpm run dev', 'pnpm dev'],
    ['/usr/local/bin/node /x/node_modules/.bin/../vite/bin/vite.js --host', 'vite --host'],
    ['npm run build', 'npm build'],
    ['-/bin/zsh -l -i', 'zsh -l -i'],
    ['python3 -m http.server 8000', 'python3 -m http.server 8000'],
    ['python3 /srv/app/server.py', 'server.py'],
    ['node', 'node'],
    ['', ''],
  ])('makes "%s" to "%s"', (command, name) => {
    expect(displayName(command)).toBe(name)
  })

  it('cuts a long command off', () => {
    const name = displayName(`curl https://example.com/${'a'.repeat(100)}`)
    expect(name).toHaveLength(40)
    expect(name.endsWith('…')).toBe(true)
  })
})

describe('processes domain, what counts as a job', () => {
  it('finds the job in the foreground of a shell, by its command', () => {
    const jobs = findJobs(
      table(
        '200 100 200 210 ttys001 Ss 10:00 -zsh',
        '210 200 210 210 ttys001 S+ 00:42 node /opt/homebrew/bin/pnpm dev',
        '211 210 210 210 ttys001 S+ 00:41 node /x/vite.js',
      ),
      [terminal({})],
    )
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({
      terminalId: 'terminal-1',
      projectId: 'weather',
      source: 'shell',
      session: null,
      name: 'pnpm dev',
      root: { pid: 210 },
    })
  })

  it('does not count a shell that waits for input, nor a job in the background', () => {
    expect(
      findJobs(
        table(
          '200 100 200 200 ttys001 Ss+ 10:00 -zsh',
          '210 200 210 200 ttys001 S 00:42 sleep 100',
        ),
        [terminal({})],
      ),
    ).toEqual([])
  })

  it('takes a script as a whole, under the name of the script', () => {
    const jobs = findJobs(
      table('200 100 200 200 ttys001 Ss+ 00:10 node /opt/homebrew/bin/pnpm run dev'),
      [terminal({ kind: 'script', title: 'pnpm dev' })],
    )
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ source: 'script', name: 'pnpm dev', root: { pid: 200 } })
  })

  it('finds the commands of a Claude session, and neither claude nor its MCP servers', () => {
    const jobs = findJobs(
      table(
        '200 100 200 200 ttys001 Ss+ 10:00 claude --session-id x',
        // An MCP server, one of them started through a shell: in the group of claude.
        '201 200 200 200 ttys001 S+ 09:59 /opt/homebrew/bin/pnpm dlx some-mcp-server',
        '202 201 200 200 ttys001 S+ 09:58 node /x/some-mcp-server',
        '203 200 200 200 ttys001 S+ 09:59 /bin/sh -c other-mcp-server',
        // What claude runs to keep the Mac awake: a group of its own, but no command.
        '204 200 204 0 ?? S 00:20 caffeinate -i -t 300',
        `210 200 210 0 ?? Ss 00:20 ${claudeShell('cd web && pnpm dev')}`,
        '211 210 210 0 ?? S 00:19 node /opt/homebrew/bin/pnpm dev',
        '212 211 212 0 ?? S 00:19 node /x/vite.js',
      ),
      [terminal({ kind: 'claude', title: 'Sitzung 1' })],
    )
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({
      source: 'claude',
      session: 'Sitzung 1',
      name: 'pnpm dev',
      root: { pid: 210 },
    })
  })

  it('names a command of Claude by its text while the shell itself does the work', () => {
    const jobs = findJobs(
      table(
        '200 100 200 200 ttys001 Ss+ 10:00 claude',
        `210 200 210 0 ?? Ss 00:20 ${claudeShell("while true; do echo '\"'\"'a'\"'\"'; done")}`,
      ),
      [terminal({ kind: 'claude', title: 'Sitzung 1' })],
    )
    expect(jobs[0]?.name).toMatch(/^while true; do echo/)
  })

  it('leaves out a claude that was typed into a shell', () => {
    expect(
      findJobs(
        table('200 100 200 210 ttys001 Ss 10:00 -zsh', '210 200 210 210 ttys001 S+ 05:00 claude'),
        [terminal({})],
      ),
    ).toEqual([])
  })

  it('finds nothing for a terminal whose program is not in the table', () => {
    expect(findJobs([], [terminal({ kind: 'script' })])).toEqual([])
  })
})
