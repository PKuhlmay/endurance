import { execFileSync } from 'node:child_process'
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

/** The first executable called `name` in the folders of a PATH, or null. */
export function findOnPath(
  name: string,
  path: string | undefined,
  isExecutable: (file: string) => boolean = canExecute,
  platform: Platform = 'darwin',
): string | null {
  const windows = platform === 'win32'
  const names = windows && !/\.[a-z]+$/i.test(name) ? windowsEndings.map((end) => name + end) : [name]
  for (const folder of (path ?? '').split(windows ? ';' : ':')) {
    if (folder === '') continue
    for (const each of names) {
      const file = windows ? `${folder.replace(/\\+$/, '')}\\${each}` : `${folder}/${each}`
      if (isExecutable(file)) return file
    }
  }
  return null
}

/**
 * What to give `spawn` for a program of the user's PATH, or null if Windows does not have it.
 * Windows looks for a bare name in the working folder first, where a project could have put a
 * program of that name; so there it is named by its place, and only an absolute folder counts.
 */
export function programFile(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: Platform = currentPlatform(),
  isExecutable: (file: string) => boolean = canExecute,
): string | null {
  if (platform !== 'win32') return name
  const path = Object.entries(env).find(([variable]) => variable.toUpperCase() === 'PATH')?.[1] ?? ''
  const folders = path
    .split(';')
    .map((folder) => folder.replaceAll('"', ''))
    .filter((folder) => /^(?:[a-z]:[\\/]|\\\\[^\\])/i.test(folder))
  return findOnPath(`${name}.exe`, folders.join(';'), isExecutable, platform)
}

/**
 * What node-pty is given to start a program. Windows starts a script (`.cmd`, `.bat`) only
 * through cmd, whose quoting is its own: with `/s` it takes the outer pair of quotes away and
 * keeps the rest as written. So the command line is put together here, and a string is what
 * node-pty then passes on unchanged.
 */
export function commandLine(
  file: string,
  args: readonly string[],
  platform: Platform,
  comspec: string,
): { file: string; args: string[] | string } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args: [...args] }
  const word = (text: string): string => (/^[\w.:\\/=-]+$/.test(text) ? text : `"${text}"`)
  return { file: comspec, args: `/d /s /c "${[file, ...args].map(word).join(' ')}"` }
}

/**
 * Whether a program gets a process group of its own, to be ended with all it started. Windows
 * has no such groups, and `detached` would give the program a console window there.
 */
export const hasProcessGroups = (platform: Platform = currentPlatform()): boolean => platform !== 'win32'

/**
 * Ends a program that was started with its own group, together with all it started. Windows has
 * no signals that could ask it to end: the whole tree goes at once.
 */
export function signalTree(pid: number, signal: NodeJS.Signals, platform = currentPlatform()): void {
  try {
    if (hasProcessGroups(platform)) process.kill(-pid, signal)
    else {
      const taskkill = `${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\taskkill.exe`
      execFileSync(taskkill, ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
        timeout: 5000,
        windowsHide: true,
      })
    }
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
