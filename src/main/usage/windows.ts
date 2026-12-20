/**
 * The sources of the usage on Windows (IDE-119): the process table from PowerShell. There is no
 * `ps` and no share of the CPU in it, only the time each process has used; the share is what was
 * added since the last reading.
 */
import { execFile } from 'node:child_process'
import { windowsToolEnvironment } from '../platform'
import type { ProcessRow } from './processes'
import type { UsageSources } from './sample'

/** PowerShell takes about a second and some CPU to answer, so not for every sample. */
const readEveryMs = 10_000

export interface WindowsReader {
  /** The process table as JSON, and the pid of the program that read it. Null if that failed. */
  read(): Promise<{ stdout: string; pid: number | undefined } | null>
  now(): number
}

interface Listed {
  ProcessId: number
  ParentProcessId: number
  WorkingSetSize: number
  /** Both in steps of 100 ns. */
  KernelModeTime: number
  UserModeTime: number
  Name: string
  CommandLine: string | null
}

const isListed = (value: unknown): value is Listed =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Listed).ProcessId === 'number' &&
  typeof (value as Listed).ParentProcessId === 'number' &&
  typeof (value as Listed).Name === 'string'

function parse(output: string): Listed[] {
  try {
    const parsed: unknown = JSON.parse(output)
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(isListed)
  } catch {
    return []
  }
}

const listCommand =
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,' +
  'KernelModeTime,UserModeTime,Name,CommandLine | ConvertTo-Json -Compress'

const powerShellReader: WindowsReader = {
  now: Date.now,
  read: () =>
    new Promise((resolve) => {
      const systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows'
      const child = execFile(
        `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
        ['-NoProfile', '-NonInteractive', '-Command', listCommand],
        {
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
          timeout: 15_000,
          windowsHide: true,
          env: windowsToolEnvironment(),
        },
        (error, stdout) => {
          if (error !== null) console.error('[usage] reading the processes failed:', error.message)
          resolve(error === null ? { stdout, pid: child.pid } : null)
        },
      )
    }),
}

export function windowsSources(reader: WindowsReader = powerShellReader): UsageSources {
  let readAt = Number.NEGATIVE_INFINITY
  let table: { rows: ProcessRow[]; readerPid: number | undefined } | null = null
  /** The used time of each process at the last reading, in milliseconds. */
  let used = new Map<number, number>()

  return {
    async readTable() {
      const now = reader.now()
      if (now - readAt < readEveryMs) return table
      const passed = now - readAt
      readAt = now
      const result = await reader.read()
      if (result === null) return (table = null)

      const before = used
      used = new Map()
      const rows = parse(result.stdout).map((row) => {
        const cpuMs = ((row.KernelModeTime || 0) + (row.UserModeTime || 0)) / 10_000
        used.set(row.ProcessId, cpuMs)
        const added = cpuMs - (before.get(row.ProcessId) ?? cpuMs)
        return {
          pid: row.ProcessId,
          ppid: row.ParentProcessId,
          rssKb: Math.round((row.WorkingSetSize || 0) / 1024),
          // As `ps` counts it: of one core. A new process with an old pid must not go below 0.
          cpuPercent: Number.isFinite(passed) ? Math.max(0, (added / passed) * 100) : 0,
          command: row.CommandLine || row.Name,
        }
      })
      return (table = { rows, readerPid: result.pid })
    },
    // What `ps` calls the resident size is all there is.
    readFootprints: async () => null,
  }
}
