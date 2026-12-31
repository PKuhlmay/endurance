// A stand-in for the claude program. No test runs the real one.
import { expect } from '@playwright/test'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

/*
 * Like claude 2.1.332 it asks the terminal for OSC 7501 and only reports its state if it gets
 * the answer, and it runs the hooks of its `--settings` file through the shell, with the payload
 * on stdin. What it reports and when is told by the test, see `fakeDoes`; by itself it only
 * runs SessionEnd after a hangup.
 *
 * Like claude it takes the terminal over (raw input, alternate screen, bracketed paste), draws
 * its size, and takes a while to save after a hangup. What happens to it goes into one file per
 * process in <tempDir>/claude. "!" makes it exit with code 3. With a file `ignore-hangup` in
 * tempDir, it does not react to the hangup at all.
 *
 * With a file `no-conversation` in tempDir, `--resume` finds nothing, and it ends as claude
 * 2.1.333 does then: a line, only the SessionEnd hook, no question to the terminal, code 1.
 * It does not get to that while there is a file `hold-refusal` there.
 */
const script = String.raw`
const { spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const box = process.argv[2]
const args = process.argv.slice(3)
const log = path.join(box, 'claude', process.pid + '.jsonl')
const write = (entry) => fs.appendFileSync(log, JSON.stringify(entry) + '\n')
const size = () => ({ cols: process.stdout.columns, rows: process.stdout.rows })
const draw = () => {
  const { cols, rows } = size()
  process.stdout.write('\x1b[H\x1b[2JFake Claude ' + cols + 'x' + rows + '\r\n> ')
}

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const resumed = option('--resume')
const settings = option('--settings')
// Read at the start, as claude does.
const hooks = settings ? JSON.parse(fs.readFileSync(settings, 'utf8')).hooks : {}
const runHooks = (event, fields) => {
  const payload = { session_id: resumed ?? option('--session-id'), cwd: process.cwd(), ...fields }
  const input = JSON.stringify({ ...payload, hook_event_name: event })
  for (const group of hooks[event] ?? []) {
    for (const hook of group.hooks) {
      const started = Date.now()
      const ran = spawnSync('/bin/sh', ['-c', hook.command], { input, encoding: 'utf8' })
      const output = ran.stdout + ran.stderr
      write({ type: 'hook', event, status: ran.status, output, ms: Date.now() - started })
    }
  }
}

const started = () =>
  write({ type: 'start', at: Date.now(), args, cwd: process.cwd(), env: process.env, ...size() })

if (resumed && fs.existsSync(path.join(box, 'no-conversation'))) {
  started()
  const pause = new Int32Array(new SharedArrayBuffer(4))
  while (fs.existsSync(path.join(box, 'hold-refusal'))) Atomics.wait(pause, 0, 0, 20)
  process.stdout.write('No conversation found with session ID: ' + resumed + '\r\n')
  runHooks('SessionEnd', { reason: 'other' })
  process.exit(1)
}

let reporting = false
const query = '\x1b]7501;?\x1b\\'
// What the terminal answers: to the query above, and to a request for its device attributes.
const answers = /\x1b\]7501;\?\x1b\\|\x1b\[\?[\d;]*c/g

// What the test tells it to do, one step per line.
let done = 0
setInterval(() => {
  const file = path.join(box, 'claude', process.pid + '.todo')
  if (!fs.existsSync(file)) return
  const lines = fs.readFileSync(file, 'utf8').split('\n').slice(0, -1)
  for (const line of lines.slice(done)) {
    done++
    const step = JSON.parse(line)
    if (step.report !== undefined && reporting) {
      process.stdout.write('\x1b]7501;' + step.report + '\x1b\\')
    }
    if (step.print !== undefined) process.stdout.write(step.print)
    if (step.hook !== undefined) runHooks(step.hook, step.fields)
    if (step.server !== undefined) {
      spawn(process.execPath, step.server, { stdio: ['ignore', 'ignore', 'inherit'] }).unref()
    }
    if (step.command !== undefined) {
      const text = "source /dev/null || true && eval '" + step.command + "' < /dev/null && pwd -P >| /dev/null"
      spawn('/bin/zsh', ['-c', text], { stdio: 'ignore', detached: true }).unref()
    }
    write({ type: 'did', refused: step.report !== undefined && !reporting })
  }
}, 20)

process.on('SIGHUP', () => {
  write({ type: 'hangup' })
  if (fs.existsSync(path.join(box, 'ignore-hangup'))) return
  runHooks('SessionEnd', { reason: 'other' })
  // Longer than the 2 seconds that a shell gets.
  setTimeout(() => {
    write({ type: 'saved' })
    process.exit(129)
  }, 2500)
})
process.stdin.setRawMode(true)
process.stdin.on('data', (chunk) => {
  const raw = chunk.toString('utf8')
  for (const answer of raw.match(answers) ?? []) {
    reporting ||= answer === query
    write({ type: 'answer', data: answer })
  }
  const data = raw.replace(answers, '')
  if (data === '') return
  write({ type: 'input', data })
  if (data !== '!') return
  process.stdout.write('\x1b[?2004l\x1b[?1049l')
  process.exit(3)
})
process.stdout.on('resize', () => {
  write({ type: 'size', ...size() })
  draw()
})
process.stdout.write('\x1b[?1049h\x1b[?2004h')
// Both at once: the answer to the first has to come first.
process.stdout.write(query + '\x1b[c')
draw()
started()
`

/** Puts a `claude` into `folder`, which a test adds to the PATH of its shell. */
export function installFakeClaude(tempDir: string, folder: string): string {
  mkdirSync(folder, { recursive: true })
  mkdirSync(join(tempDir, 'claude'), { recursive: true })
  const program = join(tempDir, 'fake-claude.cjs')
  writeFileSync(program, script)
  const file = join(folder, 'claude')
  // The Node of the test runner, by its path: the PATH of the tests does not have it.
  writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${program}' '${tempDir}' "$@"\n`)
  chmodSync(file, 0o755)
  return file
}

export interface FakeStart {
  pid: number
  at: number
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
}

/** One run of a hook command. */
export interface HookRun {
  event: string
  status: number | null
  /** What it printed, which claude may read: it has to be nothing. */
  output: string
  ms: number
}

/**
 * An OSC 7501 report, a hook event with further fields of its payload, text that it prints as it
 * is (`\r\n` for a new line), or a program that it starts (IDE-206): `server` is an MCP server, a
 * node script in the process group of claude; `command` is what Claude Code runs for its Bash
 * tool, in a shell with a group of its own and without a terminal.
 */
export type FakeStep =
  | { server: string[] }
  | { command: string }
  | { report: string }
  | { hook: string; fields?: Record<string, unknown> }
  | { print: string }

interface Entry {
  type: 'start' | 'input' | 'size' | 'hangup' | 'saved' | 'answer' | 'hook' | 'did'
  refused?: boolean
  data?: string
  cols?: number
  rows?: number
}

function entries(tempDir: string, pid: number): Entry[] {
  const file = join(tempDir, 'claude', `${pid}.jsonl`)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.endsWith('}'))
    .map((line) => JSON.parse(line) as Entry)
}

/** Every fake claude that has started, in the order started. */
export function fakeStarts(tempDir: string): FakeStart[] {
  const folder = join(tempDir, 'claude')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => {
      const pid = Number.parseInt(name, 10)
      const start = entries(tempDir, pid).find((entry) => entry.type === 'start')
      return start ? [{ ...(start as unknown as Omit<FakeStart, 'pid'>), pid }] : []
    })
    .sort((a, b) => a.at - b.at)
}

/** All that has been typed or pasted into one. */
export const typedInto = (tempDir: string, pid: number): string =>
  entries(tempDir, pid)
    .flatMap((entry) => (entry.type === 'input' ? (entry.data ?? '') : []))
    .join('')

/** "hangup" and "saved", as they happened. */
export const endingOf = (tempDir: string, pid: number): string[] =>
  entries(tempDir, pid).flatMap((entry) =>
    entry.type === 'hangup' || entry.type === 'saved' ? [entry.type] : [],
  )

/** The size after the last change of it. */
export function lastSize(tempDir: string, pid: number): string {
  const sized = entries(tempDir, pid).filter((entry) => entry.cols !== undefined)
  const last = sized.at(-1)
  return last ? `${last.cols}x${last.rows}` : ''
}

/** What the terminal has answered to the fake claude, in the order it arrived. */
export const answersTo = (tempDir: string, pid: number): string[] =>
  entries(tempDir, pid).flatMap((entry) => (entry.type === 'answer' ? (entry.data ?? '') : []))

export const hookRuns = (tempDir: string, pid: number): HookRun[] =>
  entries(tempDir, pid).flatMap((entry) =>
    entry.type === 'hook' ? [entry as unknown as HookRun] : [],
  )

/**
 * Has the fake claude do these steps, one after the other, and waits until it has. A hook has
 * reached the app by then; a report still has its way through the terminal to go.
 */
export async function fakeDoes(tempDir: string, pid: number, ...steps: FakeStep[]): Promise<void> {
  const did = (): Entry[] => entries(tempDir, pid).filter((entry) => entry.type === 'did')
  const before = did().length
  const lines = steps.map((step) => `${JSON.stringify(step)}\n`).join('')
  appendFileSync(join(tempDir, 'claude', `${pid}.todo`), lines)
  await expect.poll(() => did().length, { message: 'the fake claude acts' }).toBe(
    before + steps.length,
  )
  expect(did().filter((entry) => entry.refused), 'reports without an answer').toEqual([])
}
