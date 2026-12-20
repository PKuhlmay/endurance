/**
 * The process table of a terminal on Windows (IDE-118). There are no process groups, no
 * controlling terminal and no signals: the shell's child is taken for the job in the
 * foreground, and a terminal is ended by ending its whole tree.
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { signalTree, windowsToolEnvironment } from '../platform'
import type { ProcessRow, SystemProcesses } from './processes'

const execFileAsync = promisify(execFile)

interface Listed {
  ProcessId: number
  ParentProcessId: number
  Name: string
}

const isListed = (value: unknown): value is Listed =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Listed).ProcessId === 'number' &&
  typeof (value as Listed).ParentProcessId === 'number' &&
  typeof (value as Listed).Name === 'string'

/** Every console program has one as a child; it is not what the shell runs. */
const consoleHost = 'conhost.exe'

/**
 * The rows as `terminal/processes.ts` reads them: each process is a group of its own, and the
 * foreground group of a process is its first child, if it has one.
 */
export function parseWindowsProcesses(output: string): ProcessRow[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return []
  }
  // PowerShell writes a single object without a list around it.
  const listed = (Array.isArray(parsed) ? parsed : [parsed]).filter(isListed)
  const childOf = new Map<number, number>()
  for (const { ProcessId, ParentProcessId, Name } of listed) {
    if (Name.toLowerCase() === consoleHost || childOf.has(ParentProcessId)) continue
    childOf.set(ParentProcessId, ProcessId)
  }
  return listed.map(({ ProcessId, ParentProcessId, Name }) => ({
    pid: ProcessId,
    ppid: ParentProcessId,
    pgid: ProcessId,
    tpgid: childOf.get(ProcessId) ?? ProcessId,
    tty: '??',
    zombie: false,
    command: Name.replace(/\.exe$/i, ''),
  }))
}

const system32 = (): string => `${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32`

const listCommand =
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress'

const powerShell = (): string => `${system32()}\\WindowsPowerShell\\v1.0\\powershell.exe`
const listArguments = ['-NoProfile', '-NonInteractive', '-Command', listCommand]
const listOptions = () =>
  ({
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 10_000,
    windowsHide: true,
    // The system's variables only, not what a launcher left in the app's own (IDE-142).
    env: windowsToolEnvironment(),
  }) as const

export const windowsProcesses: SystemProcesses = {
  // PowerShell takes about a second to answer, so the app must not wait for it (IDE-179).
  async list() {
    try {
      const { stdout } = await execFileAsync(powerShell(), listArguments, listOptions())
      return parseWindowsProcesses(stdout)
    } catch (error) {
      console.error(error)
      return []
    }
  },
  // For the window that is about to close and the page that is about to reload, which need the
  // answer in the same turn.
  listNow() {
    try {
      return parseWindowsProcesses(execFileSync(powerShell(), listArguments, listOptions()))
    } catch (error) {
      console.error(error)
      return []
    }
  },
  signal: () => false,
  endTree: (pid) => signalTree(pid, 'SIGKILL', 'win32'),
}
