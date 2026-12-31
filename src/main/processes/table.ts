/** Reading the process table and the open ports, as text of `ps` and `lsof`. */
import { baseName } from '../../shared/paths'

export interface ProcessRow {
  pid: number
  ppid: number
  pgid: number
  /** The foreground process group of the controlling terminal; 0 without one. */
  tpgid: number
  /** Whether it has a controlling terminal. */
  hasTerminal: boolean
  /** Ended, but not yet collected by its parent. */
  zombie: boolean
  /** How long it has run, in whole seconds. Null where the system does not say (Windows). */
  elapsedMs: number | null
  /** The whole command line. */
  command: string
}

/** The arguments for `ps` that `parseTable` reads; the same on a Mac and with procps (IDE-146). */
export const tableArguments: readonly string[] = [
  '-e',
  '-ww',
  '-o',
  'pid=,ppid=,pgid=,tpgid=,tty=,stat=,etime=,args=',
]

const rowPattern =
  /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\S+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(.+?)\s*$/

/** Lines that are not rows are skipped. */
export function parseTable(output: string): ProcessRow[] {
  return output.split('\n').flatMap((line) => {
    const match = rowPattern.exec(line)
    if (!match) return []
    const [, pid, ppid, pgid, tpgid, tty = '', stat = '', days, hours, minutes, seconds, command = ''] = match
    const elapsed =
      ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(seconds)
    return {
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      tpgid: Number(tpgid),
      hasTerminal: !['?', '??', '-'].includes(tty),
      zombie: stat.startsWith('Z'),
      elapsedMs: elapsed * 1000,
      command,
    }
  })
}

/** The arguments for `lsof`: the TCP ports that these processes listen on, as numbers. */
export const portArguments = (pids: readonly number[]): string[] => [
  '-nP',
  '-a',
  '-iTCP',
  '-sTCP:LISTEN',
  '-p',
  pids.join(','),
  '-Fpn',
]

/** Reads the output of `lsof -Fpn`: a line `p<pid>` per process, then `n<address>:<port>` lines. */
export function parsePorts(output: string): Map<number, number[]> {
  const found = new Map<number, Set<number>>()
  let pid = 0
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    const port = /^n.*:(\d+)$/.exec(line)?.[1]
    if (port === undefined) continue
    const ports = found.get(pid) ?? new Set()
    found.set(pid, ports.add(Number(port)))
  }
  return new Map([...found].map(([key, ports]) => [key, [...ports].sort((a, b) => a - b)]))
}

/** The longest name of a command in the list. */
const nameLimit = 40

export const shorten = (text: string): string =>
  text.length > nameLimit ? `${text.slice(0, nameLimit - 1).trimEnd()}…` : text

/** Programs that run a script: the script says what it is. */
const interpreter = /^(?:node|bun|deno|python[\d.]*|ruby|perl|php)$/i
const packageManager = /^(?:pnpm|npm|yarn|bun)$/

/** A path or, for a login shell, the name with a dash. */
export const programName = (command: string): string =>
  baseName((command.trim().split(/\s+/)[0] ?? '').replace(/^-/, ''))

/**
 * What a command line is called in the list: the program without its folder, and its arguments.
 * For `node …/bin/pnpm run dev` that is "pnpm dev".
 */
export function displayName(command: string): string {
  const words = command.trim().split(/\s+/)
  let [program, ...args] = [programName(command), ...words.slice(1)]
  const script = args[0]
  if (interpreter.test(program) && script !== undefined && /[\\/]|\.\w+$/.test(script) && !script.startsWith('-')) {
    program = baseName(script)
    // The file behind a command that a package has installed: the command has no ending.
    if (script.includes('node_modules')) program = program.replace(/\.[cm]?js$/, '')
    args = args.slice(1)
  }
  if (packageManager.test(program) && args[0] === 'run') args = args.slice(1)
  return shorten([program, ...args].join(' '))
}
