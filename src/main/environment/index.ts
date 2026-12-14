import { app } from 'electron'
import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { currentPlatform, defaultShell } from '../platform'
import { cacheEnvironment, resolveUserEnvironment, type UserEnvironment } from './resolve'
import { resolveWindowsEnvironment } from './windows'

export type { UserEnvironment } from './resolve'

const abort = new AbortController()

async function resolveOnce(): Promise<UserEnvironment> {
  // The system locale is only available once the app is ready.
  await app.whenReady()
  // Windows has no login shell; its variables are in the registry (IDE-118).
  const result =
    currentPlatform() === 'win32'
      ? await resolveWindowsEnvironment(process.env, homedir(), 10_000)
      : await resolveUserEnvironment({
          shell: userInfo().shell || process.env.SHELL || defaultShell(process.platform),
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

const cache = cacheEnvironment(resolveOnce)

/**
 * The user's environment, resolved once per app run (see `refreshUserEnvironment`). Every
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
