import { app } from 'electron'
import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { currentPlatform } from '../platform'
import { cacheEnvironment, resolveUserEnvironment, type UserEnvironment } from './resolve'
import { pickShell } from './shell-env'
import { resolveWindowsEnvironment } from './windows'

export type { UserEnvironment } from './resolve'

const abort = new AbortController()

async function resolve(): Promise<UserEnvironment> {
  // The system locale is only available once the app is ready.
  await app.whenReady()
  // Windows has no login shell; its variables are in the registry (IDE-118).
  const result =
    currentPlatform() === 'win32'
      ? await resolveWindowsEnvironment(process.env, homedir(), 10_000)
      : await resolveUserEnvironment({
          shell: pickShell(() => userInfo().shell, process.env, process.platform),
          baseEnv: process.env,
          systemLocale: app.getSystemLocale(),
          localeExists: (locale) => existsSync(`/usr/share/locale/${locale}`),
          homeDir: homedir(),
          platform: process.platform,
          timeoutMs: 10_000,
          signal: abort.signal,
        })
  if (result.failure !== null && !abort.signal.aborted) {
    console.warn(`[environment] using the fallback environment: ${result.failure}`)
  }
  return result
}

/**
 * A login shell is slow and runs once. The registry answers quickly, so on Windows it is asked
 * again: a PATH that an installer has just changed counts in the next terminal.
 */
const cache = cacheEnvironment(resolve, currentPlatform() === 'win32' ? 2000 : undefined)

/**
 * The user's environment, resolved once per app run (see `refreshUserEnvironment`), on Windows
 * again when it is older than two seconds. Every
 * `git`, `claude`, `rg`, language server and shell the app starts must get this, never
 * `process.env`.
 */
export const getUserEnvironment = (): Promise<UserEnvironment> => cache.get()

/**
 * Runs the login shell again, so that what was installed since the app started is found, also
 * in a folder that the profile has only now added to PATH.
 */
export const refreshUserEnvironment = (): Promise<UserEnvironment> => cache.refresh()

/** Kills a login shell that is still running, so it does not outlive the app. */
export function cancelUserEnvironment(): void {
  abort.abort()
}
