/** Reads what `windows-env.ts` puts together: the two registry keys and the shell to use. */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { findOnPath, installFolders, windowsToolEnvironment } from '../platform'
import type { UserEnvironment } from './resolve'
import { cleanLaunchEnv } from './shell-env'
import { parseRegExport, windowsEnv, type RegistryValue } from './windows-env'

const run = promisify(execFile)

const machineKey = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'
const userKey = 'HKCU\\Environment'

/**
 * One key of the registry. `reg export` and not `reg query`, which prints in the console's code
 * page and would garble a user name with an umlaut; the export is UTF-16.
 */
async function readKey(reg: string, key: string, folder: string, timeoutMs: number): Promise<RegistryValue[]> {
  const file = join(folder, `${key.startsWith('HKLM') ? 'machine' : 'user'}.reg`)
  // The system's variables only. This is the place that builds the user environment, so it
  // cannot take it from `getUserEnvironment` (IDE-142); `reg` needs nothing of the user's own.
  await run(reg, ['export', key, file, '/y'], {
    timeout: timeoutMs,
    windowsHide: true,
    env: windowsToolEnvironment(),
  })
  return parseRegExport(await readFile(file, 'utf16le'))
}

export async function resolveWindowsEnvironment(
  baseEnv: NodeJS.ProcessEnv,
  homeDir: string,
  timeoutMs: number,
): Promise<UserEnvironment> {
  const base = cleanLaunchEnv(baseEnv)
  const systemRoot = baseEnv['SystemRoot'] ?? 'C:\\Windows'
  let failure: string | null = null
  let machine: RegistryValue[] = []
  let user: RegistryValue[] = []
  try {
    const folder = await mkdtemp(join(tmpdir(), 'endurance-env-'))
    try {
      const reg = `${systemRoot}\\System32\\reg.exe`
      ;[machine, user] = await Promise.all([
        readKey(reg, machineKey, folder, timeoutMs),
        readKey(reg, userKey, folder, timeoutMs),
      ])
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  const env = windowsEnv(base, machine, user)
  // The native installer of Claude Code puts claude there and leaves the PATH alone.
  env['PATH'] = [env['PATH'], ...installFolders('win32', homeDir)].filter(Boolean).join(';')

  const windowsPowerShell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const shell = findOnPath('pwsh.exe', env['PATH'], undefined, 'win32') ?? windowsPowerShell
  return { env, shell, source: failure === null ? 'login-shell' : 'fallback', failure }
}
