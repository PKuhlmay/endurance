import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Platform } from '../platform'
import { cleanLaunchEnv, fallbackEnv, parseEnvDump, withLocale, type Env } from './shell-env'

export interface UserEnvironment {
  /** What every child process of the app gets: git, claude, rg, language servers, shells. */
  env: Readonly<Env>
  /** The user's shell. */
  shell: string
  source: 'login-shell' | 'fallback'
  /** Why the fallback is in use, otherwise null. */
  failure: string | null
}

export interface ResolveOptions {
  shell: string
  baseEnv: NodeJS.ProcessEnv
  systemLocale: string
  localeExists: (locale: string) => boolean
  homeDir: string
  platform: Platform
  timeoutMs: number
  signal?: AbortSignal
}

const maxOutput = 4 * 1024 * 1024
/** How long a shell may take to exit after it has printed the environment. */
const exitGraceMs = 2000

/**
 * Runs the shell as a login and interactive shell, so that all profile files apply, and lets it
 * print its environment. Interactive matters: many tools add themselves to PATH in .zshrc only.
 */
function readLoginShellEnv(options: ResolveOptions, env: Env): Promise<Env> {
  const { shell, homeDir, timeoutMs, signal } = options
  const marker = `__ENDURANCE_ENV_${randomUUID()}__`
  const command = `printf '%s' '${marker}'; /usr/bin/env -0; printf '%s' '${marker}'`

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const child = spawn(shell, ['-l', '-i', '-c', command], {
      cwd: homeDir,
      env,
      // A session of its own: the interactive shell cannot grab the terminal `pnpm dev` runs in,
      // and the whole process group can be killed.
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let output = ''
    let settled = false

    const settle = (): boolean => {
      if (settled) return false
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      // Background processes started by the profile may keep the pipe open forever.
      child.stdout.destroy()
      return true
    }
    const fail = (reason: string): void => {
      if (!settle()) return
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // The process group has already ended.
        }
      }
      reject(new Error(reason))
    }
    const succeed = (result: Env): void => {
      if (!settle()) return
      // Only the shell, not its group: agents the profile started must live on.
      const straggler = setTimeout(() => child.kill('SIGKILL'), exitGraceMs)
      straggler.unref()
      child.once('exit', () => clearTimeout(straggler))
      resolve(result)
    }

    const timer = setTimeout(
      () => fail(`the login shell did not answer within ${timeoutMs} ms`),
      timeoutMs,
    )
    const onAbort = (): void => fail('aborted')
    signal?.addEventListener('abort', onAbort)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output += chunk
      const result = parseEnvDump(output, marker)
      if (result) succeed(result)
      else if (output.length > maxOutput) fail('the login shell printed too much output')
    })
    child.on('error', (error) => fail(error.message))

    const ended = (): void => fail('the login shell ended without printing its environment')
    child.on('close', ended)
    // `close` never comes if a background process holds the pipe, so `exit` has a short backstop.
    child.on('exit', () => setTimeout(ended, 500).unref())
  })
}

export interface EnvironmentCache {
  /** Read on the first call, then the same until it is older than allowed. */
  get(): Promise<UserEnvironment>
  /** Reads again. A fallback never replaces what was read properly before. */
  refresh(): Promise<UserEnvironment>
}

/** Without `maxAgeMs` the first answer is good for the rest of the run. */
export function cacheEnvironment(
  read: () => Promise<UserEnvironment>,
  maxAgeMs = Number.POSITIVE_INFINITY,
  now: () => number = Date.now,
): EnvironmentCache {
  let pending: Promise<UserEnvironment> | null = null
  /** When the last reading ended; not a number to compare with while one is running. */
  let readAt: number | null = null

  async function keep(reading: Promise<UserEnvironment>): Promise<UserEnvironment> {
    readAt = null
    const result = await reading
    readAt = now()
    return result
  }
  async function readAgain(before: UserEnvironment): Promise<UserEnvironment> {
    const after = await read()
    return after.source === 'login-shell' || before.source === 'fallback' ? after : before
  }

  const get = (): Promise<UserEnvironment> => {
    if (pending === null) pending = keep(read())
    else if (readAt !== null && now() - readAt >= maxAgeMs) pending = keep(pending.then(readAgain))
    return pending
  }
  return {
    get,
    async refresh() {
      const result = await readAgain(await get())
      pending = keep(Promise.resolve(result))
      return result
    },
  }
}

/** Never rejects and never takes much longer than the timeout. */
export async function resolveUserEnvironment(options: ResolveOptions): Promise<UserEnvironment> {
  const { shell, baseEnv, systemLocale, localeExists, homeDir } = options
  const launchEnv = withLocale(cleanLaunchEnv(baseEnv), systemLocale, localeExists, options.platform)
  try {
    const env = await readLoginShellEnv(options, launchEnv)
    return { env, shell, source: 'login-shell', failure: null }
  } catch (error) {
    return {
      env: fallbackEnv(launchEnv, homeDir, options.platform),
      shell,
      source: 'fallback',
      failure: error instanceof Error ? error.message : String(error),
    }
  }
}
