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
  const common = [`${homeDir}/.local/bin`]
  if (platform === 'darwin') {
    return [...common, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']
  }
  return [...common, '/usr/local/bin']
}
