/** What can run in a terminal, and with which environment. Decided here, never by the UI. */
import { basename } from 'node:path'
import type { UserEnvironment } from '../environment'

export interface Program {
  /** Path of the program. A bare name is looked up in the PATH of its environment. */
  file: string
  args: readonly string[]
  /** Short name for the tab. */
  title: string
  /** Set on top of the user's and the terminal's variables. */
  env?: Readonly<Record<string, string>>
  /** Instead of the folder of the project, for example a Git worktree. */
  cwd?: string
  /**
   * Set for a Claude session; returns its current name. Ending such a program loses something
   * although it holds no job in the foreground, so the app asks about it by this name.
   */
  claudeSession?: () => string
  /** Set for a script of a package.json: the terminal runs nothing else, so it is one job. */
  isScript?: true
  /** How long the program may take to end after the hangup before it is killed. */
  graceMs?: number
}

/** The TERM of every terminal. node-pty sets TERM from its `name` option. */
export const terminalName = 'xterm-256color'

export function terminalEnvironment(
  userEnv: Readonly<Record<string, string>>,
  appVersion: string,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    ...userEnv,
    TERM: terminalName,
    // What makes tools use 24-bit colors.
    COLORTERM: 'truecolor',
    TERM_PROGRAM: 'Endurance',
    TERM_PROGRAM_VERSION: appVersion,
    ...extra,
  }
}

/**
 * The user's shell as a login and interactive shell, so that the whole profile applies.
 * PowerShell (Windows) loads its profile by itself.
 */
export function shellProgram({ shell }: Pick<UserEnvironment, 'shell'>): Program {
  if (/(^|\\)(pwsh|powershell)\.exe$/i.test(shell)) {
    return { file: shell, args: ['-NoLogo'], title: 'PowerShell' }
  }
  return { file: shell, args: ['-l', '-i'], title: basename(shell) }
}

export type PackageManager = 'pnpm' | 'yarn' | 'npm' | 'bun'

const packageManagers: readonly PackageManager[] = ['pnpm', 'yarn', 'npm', 'bun']

/** The manager that the `packageManager` field of a package.json names: `pnpm@9.15.0`. */
export function packageManagerFromField(field: unknown): PackageManager | null {
  if (typeof field !== 'string') return null
  const name = field.split('@')[0]
  return packageManagers.find((manager) => manager === name) ?? null
}

/** Lockfile names by the manager they belong to, in the order that wins if several are there. */
const lockfiles: readonly (readonly [PackageManager, readonly string[]])[] = [
  ['pnpm', ['pnpm-lock.yaml']],
  ['yarn', ['yarn.lock']],
  ['bun', ['bun.lock', 'bun.lockb']],
  ['npm', ['package-lock.json', 'npm-shrinkwrap.json']],
]

/** The manager of the lockfile among the names of a folder's entries, if there is one. */
export function packageManagerFromLockfiles(names: Iterable<string>): PackageManager | null {
  const present = new Set(names)
  return lockfiles.find(([, files]) => files.some((file) => present.has(file)))?.[0] ?? null
}

/** Runs one script of a package.json. The script name is checked against the file by the caller. */
export function scriptProgram(manager: PackageManager, script: string): Program {
  return { file: manager, args: ['run', script], title: script }
}
