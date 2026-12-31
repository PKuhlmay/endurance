/** Where the processes and their ports are read from: `ps` and `lsof`, PowerShell on Windows. */
import { execFile } from 'node:child_process'
import { findOnPath, type Platform } from '../platform'
import { systemProcesses } from '../terminal/processes'
import { windowsProcesses } from '../terminal/windows-processes'
import type { ProcessesServiceOptions } from './service'
import { parsePorts, parseTable, portArguments, tableArguments } from './table'

const toolFolders = '/usr/sbin:/usr/bin:/sbin:/bin'

type System = Pick<ProcessesServiceOptions, 'readTable' | 'readPorts' | 'signal' | 'endTree' | 'pace'>

/** What a tool of the system prints, also if it ends with an error; null if it did not run. */
function run(file: string, args: readonly string[]): Promise<{ stdout: string; failed: boolean }> {
  return new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 2000,
        cwd: '/',
        // The format of the numbers must not depend on the user's language.
        env: { LC_ALL: 'C' },
      },
      (error, stdout) => resolve({ stdout, failed: error !== null }),
    )
  })
}

const unixSystem = (platform: Platform): System => ({
  async readTable() {
    const { stdout, failed } = await run('/bin/ps', tableArguments)
    return failed ? null : parseTable(stdout)
  },
  async readPorts(pids) {
    // Not every Linux has it; then the list has no ports.
    const lsof = findOnPath('lsof', toolFolders, undefined, platform)
    if (lsof === null) return new Map()
    // It ends with an error if one of the processes has no port.
    return parsePorts((await run(lsof, portArguments(pids))).stdout)
  },
  signal: (target, name) => void systemProcesses.signal(target, name),
  pace: { idle: 3000, detail: 1000, ending: 500 },
})

/**
 * Windows has no groups, no signals and no age in its table, and PowerShell takes about a second
 * to answer. The jobs of the terminals and the scripts are listed there, without ports and without
 * the commands of Claude.
 */
const windowsSystem: System = {
  async readTable() {
    const rows = await windowsProcesses.list()
    if (rows.length === 0) return null
    return rows.map(({ pid, ppid, pgid, tpgid, zombie, command }) => ({
      pid,
      ppid,
      pgid,
      tpgid,
      hasTerminal: false,
      zombie,
      elapsedMs: null,
      command,
    }))
  },
  readPorts: async () => new Map(),
  signal: () => {},
  endTree: (pid) => windowsProcesses.endTree?.(pid),
  pace: { idle: 10_000, detail: 5000, ending: 2000 },
}

export const systemFor = (platform: Platform): System =>
  platform === 'win32' ? windowsSystem : unixSystem(platform)
