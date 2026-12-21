import { execFile, execFileSync } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'


/**
 * The one place that knows how the systems differ. Nothing else in the main process asks
 * `process.platform`; it takes what it needs from here, and gets the platform as a parameter so
 * that a unit test can check the Linux way on a Mac.
 */
export type Platform = NodeJS.Platform

/** The system the app runs on: the one place that reads it. */
export function currentPlatform(): Platform {
  return process.platform
}

/** The shell of a user the system does not name one for. */
export function defaultShell(platform: Platform): string {
  return platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
}

/** Where tools are installed that a failed login shell leaves out of the PATH, first one first. */
export function installFolders(platform: Platform, homeDir: string): string[] {
  if (platform === 'win32') return [`${homeDir}\\.local\\bin`]
  const common = [`${homeDir}/.local/bin`]
  if (platform === 'darwin') {
    return [...common, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']
  }
  return [...common, '/usr/local/bin']
}

/** The endings of what Windows can start, in the order it tries them. */
const windowsEndings = ['.exe', '.cmd', '.bat']

/** A drive or UNC path: what on Windows does not depend on the working folder. */
const windowsAbsolute = /^(?:[a-z]:[\\/]|\\\\[^\\])/i

/**
 * The first executable called `name` in the folders of a PATH, or null. A relative entry (".",
 * "bin", "node_modules/.bin") is skipped: it would lead into whatever folder the program is
 * started in, which can be a project of someone else (IDE-134).
 */
export function findOnPath(
  name: string,
  path: string | undefined,
  isExecutable: (file: string) => boolean = canExecute,
  platform: Platform = 'darwin',
): string | null {
  const windows = platform === 'win32'
  const names = windows && !/\.[a-z]+$/i.test(name) ? windowsEndings.map((end) => name + end) : [name]
  for (const folder of (path ?? '').split(windows ? ';' : ':')) {
    if (windows ? !windowsAbsolute.test(folder) : !folder.startsWith('/')) continue
    for (const each of names) {
      const file = windows ? `${folder.replace(/\\+$/, '')}\\${each}` : `${folder}/${each}`
      if (isExecutable(file)) return file
    }
  }
  return null
}

/**
 * What to give `spawn` for a program of the user's PATH, or null if there is none. A bare name
 * would be looked for in the working folder first on Windows, and in a relative entry of the PATH
 * elsewhere, where a project could have put a program of that name; so the program is named by
 * its place, and only an absolute folder counts.
 */
export function programFile(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: Platform = currentPlatform(),
  isExecutable: (file: string) => boolean = canExecute,
): string | null {
  const path = Object.entries(env).find(([variable]) => variable.toUpperCase() === 'PATH')?.[1] ?? ''
  if (platform !== 'win32') return findOnPath(name, path, isExecutable, platform)
  const folders = path.split(';').map((folder) => folder.replaceAll('"', ''))
  return findOnPath(`${name}.exe`, folders.join(';'), isExecutable, platform)
}

/**
 * What node-pty is given to start a program. Windows starts a script (`.cmd`, `.bat`) only
 * through cmd, whose quoting is its own: with `/s` it takes the outer pair of quotes away and
 * keeps the rest as written. So the command line is put together here, and a string is what
 * node-pty then passes on unchanged.
 *
 * cmd has no quoting that holds for every character: inside a pair of quotes a `"` ends the
 * quotation (`& calc &` then runs), and `%` (a variable), `^` and `!` (delayed expansion) are
 * read whatever the quotes say, as is a line break. Nothing here can escape them for sure, so a
 * word with one of them is refused, as Node does since the "BatBadBut" findings (IDE-139).
 */
export function commandLine(
  file: string,
  args: readonly string[],
  platform: Platform,
  comspec: string,
): { file: string; args: string[] | string } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args: [...args] }
  const unsafe = [file, ...args].find((text) => /["%^!\r\n\0]/.test(text))
  if (unsafe !== undefined) {
    throw new Error(`Not a safe argument for a script run through cmd: ${JSON.stringify(unsafe)}`)
  }
  const word = (text: string): string => (/^[\w.:\\/=-]+$/.test(text) ? text : `"${text}"`)
  return { file: comspec, args: `/d /s /c "${[file, ...args].map(word).join(' ')}"` }
}

/** What Windows' own tools need to find their files and answer; names are compared in lower case. */
const windowsToolVariables = new Set(
  [
    'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP',
    'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
    'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
    'PSModulePath', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'OS', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    // Where PowerShell keeps what it knows of its modules, if the system has set another place.
    // Without it PowerShell reads all modules again, longer than the callers here wait.
    'PSModuleAnalysisCachePath',
  ].map((name) => name.toLowerCase()),
)

/**
 * The environment of the tools that Windows brings along (`taskkill`, `reg`, PowerShell reading
 * the process table). They take their orders from the arguments and need nothing of the user's
 * shell, so they get the system's variables and not the whole environment of the app, which
 * holds what a launcher left in it (`NODE_OPTIONS`, `ELECTRON_*`, tokens). `getUserEnvironment`
 * is for programs of the user and cannot be asked here: it is asynchronous, and it is built by
 * calling `reg`. Terminals and the programs of a project do not use this.
 */
export function windowsToolEnvironment(
  base: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && windowsToolVariables.has(name.toLowerCase())) env[name] = value
  }
  return env
}

/**
 * Whether a program gets a process group of its own, to be ended with all it started. Windows
 * has no such groups, and `detached` would give the program a console window there.
 */
export const hasProcessGroups = (platform: Platform = currentPlatform()): boolean => platform !== 'win32'

/**
 * Ends a program that was started with its own group, together with all it started. Windows has
 * no signals that could ask it to end: the whole tree goes at once. taskkill is started and not
 * waited for, as the app must not stand still meanwhile (IDE-179); whoever needs the end waits
 * for the program itself.
 */
export function signalTree(pid: number, signal: NodeJS.Signals, platform = currentPlatform()): void {
  try {
    if (hasProcessGroups(platform)) process.kill(-pid, signal)
    else {
      const taskkill = `${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\taskkill.exe`
      // An error means that the tree has already ended.
      execFile(
        taskkill,
        ['/pid', String(pid), '/t', '/f'],
        { timeout: 5000, windowsHide: true, env: windowsToolEnvironment() },
        () => {},
      )
    }
  } catch {
    // The tree has already ended.
  }
}

/**
 * Like `signalTree`, and waits until taskkill is done. For what runs while the app quits and
 * goes on at once, such as removing the folder of a clone that git still holds files of.
 */
export function signalTreeNow(pid: number, signal: NodeJS.Signals, platform = currentPlatform()): void {
  if (hasProcessGroups(platform)) {
    signalTree(pid, signal, platform)
    return
  }
  try {
    const taskkill = `${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\taskkill.exe`
    execFileSync(taskkill, ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      timeout: 5000,
      windowsHide: true,
      env: windowsToolEnvironment(),
    })
  } catch {
    // The tree has already ended.
  }
}

function canExecute(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
