import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cacheEnvironment,
  resolveUserEnvironment,
  type ResolveOptions,
  type UserEnvironment,
} from '../../src/main/environment/resolve'
import {
  cleanLaunchEnv,
  fallbackEnv,
  parseEnvDump,
  pickShell,
  utf8Locale,
  withLocale,
} from '../../src/main/environment/shell-env'
import { onWindows } from './mac-only'

const allLocales = (): boolean => true
const germanOnly = (locale: string): boolean => locale === 'de_DE.UTF-8'

describe('cleaning the launch environment', () => {
  it('drops what describes the launcher and keeps what describes the user', () => {
    const cleaned = cleanLaunchEnv({
      HOME: '/Users/someone',
      SSH_AUTH_SOCK: '/tmp/agent',
      PNPM_HOME: '/Users/someone/Library/pnpm',
      PATH: '/usr/bin',
      npm_lifecycle_script: 'x',
      pnpm_config_verify_deps_before_run: 'false',
      PNPM_PACKAGE_NAME: 'endurance',
      PNPM_SCRIPT_SRC_DIR: '/x',
      INIT_CWD: '/x',
      NODE: '/x/node',
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
      NODE_ENV: 'development',
      NODE_ENV_ELECTRON_VITE: 'development',
      ENDURANCE_USER_DATA: '/x',
      TERM: 'dumb',
      TERM_PROGRAM: 'Other',
      ITERM_SESSION_ID: 'x',
      LC_TERMINAL: 'x',
      COLUMNS: '80',
      NO_COLOR: '1',
      FORCE_COLOR: '1',
      CLAUDECODE: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'x',
      AI_AGENT: 'x',
      ENABLE_IDE_INTEGRATION: '1',
      UNSET: undefined,
    })

    expect(cleaned).toEqual({
      HOME: '/Users/someone',
      SSH_AUTH_SOCK: '/tmp/agent',
      PNPM_HOME: '/Users/someone/Library/pnpm',
      PATH: '/usr/bin',
    })
  })

  it('drops what a Claude session sets for its own commands, only if one is the launcher', () => {
    const own = {
      GIT_EDITOR: 'true',
      DISABLE_AUTOUPDATER: '1',
      COREPACK_ENABLE_AUTO_PIN: '0',
      NoDefaultCurrentDirectoryInExePath: '1',
    }

    expect(cleanLaunchEnv({ ...own, CLAUDECODE: '1' })).toEqual({})
    expect(cleanLaunchEnv({ ...own, CLAUDE_CODE_ENTRYPOINT: 'cli' })).toEqual({})
    expect(cleanLaunchEnv(own), 'set by the user').toEqual(own)
  })

  it('keeps a NODE_ENV that electron-vite did not set', () => {
    expect(cleanLaunchEnv({ NODE_ENV: 'test', CLAUDECODE: '1' })).toEqual({ NODE_ENV: 'test' })
  })

  it('removes the PATH entries a package script adds, and only then', () => {
    const PATH = '/repo/node_modules/.bin:/pnpm/dist/node-gyp-bin:/opt/homebrew/bin:/usr/bin'

    expect(cleanLaunchEnv({ PATH, npm_lifecycle_event: 'dev' }).PATH).toBe(
      '/opt/homebrew/bin:/usr/bin',
    )
    expect(cleanLaunchEnv({ PATH, CLAUDECODE: '1' })).toEqual({ PATH })
  })
})

describe('locale', () => {
  it('uses the system locale if macOS has it, else en_US', () => {
    expect(utf8Locale('de-DE', germanOnly)).toBe('de_DE.UTF-8')
    expect(utf8Locale('en-DE', germanOnly)).toBe('en_US.UTF-8')
    expect(utf8Locale('de', allLocales)).toBe('en_US.UTF-8')
  })

  it('takes language and region from a locale with a script', () => {
    expect(utf8Locale('zh-Hans-CN', allLocales)).toBe('zh_CN.UTF-8')
  })

  // Outside of a Mac the name built from the system locale need not be installed; C.UTF-8 is.
  it('takes C.UTF-8 on Linux', () => {
    expect(withLocale({}, 'de-DE', germanOnly, 'linux')).toEqual({ LANG: 'C.UTF-8' })
  })

  it('sets LANG only when the environment has no locale', () => {
    expect(withLocale({}, 'de-DE', germanOnly)).toEqual({ LANG: 'de_DE.UTF-8' })
    for (const name of ['LANG', 'LC_ALL', 'LC_CTYPE']) {
      const env = { [name]: 'fr_FR.UTF-8' }
      expect(withLocale(env, 'de-DE', germanOnly)).toEqual(env)
    }
  })
})

describe('reading the environment dump', () => {
  const dump = (body: string): string => `profile noise\nMARK${body}MARK\nlogout noise`

  it('reads null-separated entries between the markers', () => {
    const output = dump('PATH=/a:/b\0MULTI=one\ntwo\0EQUALS=a=b\0EMPTY=\0')

    expect(parseEnvDump(output, 'MARK')).toEqual({
      PATH: '/a:/b',
      MULTI: 'one\ntwo',
      EQUALS: 'a=b',
      EMPTY: '',
    })
  })

  it('drops the variables of the one-off shell session', () => {
    const output = dump('PATH=/a\0PWD=/x\0OLDPWD=/y\0SHLVL=1\0_=/usr/bin/env\0')

    expect(parseEnvDump(output, 'MARK')).toEqual({ PATH: '/a' })
  })

  it('waits for the closing marker and refuses a dump without PATH', () => {
    expect(parseEnvDump(dump('PATH=/a\0'), 'MARK')).not.toBeNull()
    expect(parseEnvDump('noiseMARKPATH=/a\0', 'MARK')).toBeNull()
    expect(parseEnvDump(dump('HOME=/x\0'), 'MARK')).toBeNull()
    expect(parseEnvDump('', 'MARK')).toBeNull()
  })
})

describe('the user shell (IDE-148)', () => {
  const noEntry = (): string => {
    throw new Error('ENOENT: no passwd entry for the user')
  }

  it('is the one of the passwd entry', () => {
    expect(pickShell(() => '/bin/fish', { SHELL: '/bin/bash' }, 'darwin')).toBe('/bin/fish')
  })

  it('is SHELL when the user has no passwd entry, as in a container or with LDAP', () => {
    expect(pickShell(noEntry, { SHELL: '/bin/bash' }, 'linux')).toBe('/bin/bash')
  })

  it('is the shell of the system when there is nothing else', () => {
    expect(pickShell(noEntry, {}, 'darwin')).toBe('/bin/zsh')
    expect(pickShell(() => '', {}, 'linux')).toBe('/bin/bash')
  })
})

describe('fallback environment', () => {
  it('adds the usual install folders in front of PATH, without duplicates', () => {
    const env = fallbackEnv({ PATH: '/usr/local/bin:/usr/bin', HOME: '/h' }, '/h', 'darwin')

    expect(env).toEqual({
      PATH: '/h/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin',
      HOME: '/h',
    })
  })

  it('works without any PATH', () => {
    expect(fallbackEnv({}, '/h', 'darwin').PATH).toBe(
      '/h/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    )
  })
})

// These start the real zsh. HOME and ZDOTDIR point to an empty folder, so only the system-wide
// startup files and the ones written here run, never the user's profile.
describe('the environment of an app run', () => {
  const answer = (PATH: string, source: UserEnvironment['source']): UserEnvironment => ({
    env: { PATH },
    shell: '/bin/zsh',
    source,
    failure: source === 'fallback' ? 'no answer' : null,
  })
  const reading = (...answers: UserEnvironment[]): (() => Promise<UserEnvironment>) => {
    let next = 0
    return async () => answers[next++] ?? answer('read too often', 'fallback')
  }

  it('is read once, and again when asked to', async () => {
    const cache = cacheEnvironment(
      reading(answer('/before', 'login-shell'), answer('/after', 'login-shell')),
    )

    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/before' } })
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/before' } })
    await expect(cache.refresh()).resolves.toMatchObject({ env: { PATH: '/after' } })
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/after' } })
  })

  it('is read again once it is older than allowed, and not before', async () => {
    let now = 0
    const cache = cacheEnvironment(
      reading(answer('/before', 'login-shell'), answer('/after', 'login-shell')),
      2000,
      () => now,
    )

    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/before' } })
    now = 1999
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/before' } })
    now = 2000
    const both = await Promise.all([cache.get(), cache.get()])
    expect(both.map(({ env }) => env.PATH)).toEqual(['/after', '/after'])
  })

  it('keeps what it has when reading an old one again fails', async () => {
    let now = 0
    const cache = cacheEnvironment(
      reading(answer('/good', 'login-shell'), answer('/poor', 'fallback'), answer('/new', 'login-shell')),
      2000,
      () => now,
    )
    await cache.get()

    now = 2000
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/good' } })
    now = 4000
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/new' } })
  })

  it('does not trade what the shell gave for a fallback', async () => {
    const cache = cacheEnvironment(
      reading(answer('/good', 'login-shell'), answer('/poor', 'fallback')),
    )
    await cache.get()

    await expect(cache.refresh()).resolves.toMatchObject({ env: { PATH: '/good' } })
    await expect(cache.get()).resolves.toMatchObject({ env: { PATH: '/good' } })
  })

  it('takes a newer fallback in place of an older one', async () => {
    const cache = cacheEnvironment(
      reading(answer('/old', 'fallback'), answer('/new', 'fallback')),
    )

    await expect(cache.refresh()).resolves.toMatchObject({ env: { PATH: '/new' } })
  })
})

describe('resolving through a login shell', { timeout: 20_000 }, () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'endurance-env-'))
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  /** What launchd gives an app started from Finder: a minimal PATH and no locale. */
  const options = (overrides: Partial<ResolveOptions> = {}): ResolveOptions => ({
    shell: '/bin/zsh',
    baseEnv: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, ZDOTDIR: home },
    systemLocale: 'de-DE',
    localeExists: germanOnly,
    homeDir: home,
    platform: 'darwin',
    timeoutMs: 8000,
    ...overrides,
  })

  const profile = (name: string, content: string): void =>
    writeFileSync(join(home, name), `${content}\n`)

  const isRunning = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  // These run zsh with .zprofile and .zshrc, as the Mac does; Windows reads the registry instead.
  const zshIt = it.skipIf(onWindows)
  const noWindows = ' (not on Windows: runs zsh)'

  zshIt(`picks up what the login and the interactive profile export${noWindows}`, async () => {
    profile('.zprofile', "export PATH=/from/zprofile:$PATH\necho 'welcome'")
    profile('.zshrc', "export PATH=/from/zshrc:$PATH\nprint -n 'prompt junk'")

    const result = await resolveUserEnvironment(options())

    expect(result.failure).toBeNull()
    expect(result.source).toBe('login-shell')
    expect(result.env.PATH?.split(':')).toEqual(
      expect.arrayContaining(['/from/zprofile', '/from/zshrc', '/usr/bin']),
    )
    expect(result.env.LANG).toBe('de_DE.UTF-8')
    expect(result.env.SHLVL).toBeUndefined()
  })

  zshIt(`keeps what the profile sets on purpose, also under a Claude session as launcher${noWindows}`, async () => {
    profile('.zshrc', 'export CLAUDE_CONFIG_DIR=/mine\nexport GIT_EDITOR=vim')
    const { baseEnv } = options()
    const launcher = {
      ...baseEnv,
      CLAUDECODE: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CONFIG_DIR: '/theirs',
      GIT_EDITOR: 'true',
    }

    const { env } = await resolveUserEnvironment(options({ baseEnv: launcher }))

    expect(env.CLAUDE_CONFIG_DIR).toBe('/mine')
    expect(env.GIT_EDITOR).toBe('vim')
    expect(Object.keys(env).filter((name) => name.startsWith('CLAUDE'))).toEqual([
      'CLAUDE_CONFIG_DIR',
    ])
  })

  zshIt(`gives up on a hanging profile, falls back and kills the shell${noWindows}`, async () => {
    const pidFile = join(home, 'pid')
    profile('.zshrc', `echo $$ > '${pidFile}'\nsleep 30`)
    const started = Date.now()

    const result = await resolveUserEnvironment(options({ timeoutMs: 1500 }))

    expect(result.source).toBe('fallback')
    expect(result.failure).toBe('the login shell did not answer within 1500 ms')
    expect(Date.now() - started).toBeLessThan(5000)
    expect(result.env.PATH).toContain('/opt/homebrew/bin')
    expect(result.env.LANG).toBe('de_DE.UTF-8')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await expect.poll(() => isRunning(pid)).toBe(false)
  })

  zshIt(`is not held up by a background process that keeps the output open${noWindows}`, async () => {
    profile('.zshrc', 'export FROM_PROFILE=yes\n(sleep 6 &)')
    const started = Date.now()

    const result = await resolveUserEnvironment(options())

    expect(result.env.FROM_PROFILE).toBe('yes')
    expect(Date.now() - started).toBeLessThan(4000)
  })

  it('falls back when the shell cannot be started', async () => {
    const result = await resolveUserEnvironment(options({ shell: join(home, 'no-such-shell') }))

    expect(result.source).toBe('fallback')
    expect(result.failure).toContain('ENOENT')
    expect(result.env.PATH).toContain('/usr/bin')
  })

  zshIt(`falls back when the shell ends without printing an environment${noWindows}`, async () => {
    profile('.zshrc', 'exit 3')

    const result = await resolveUserEnvironment(options())

    expect(result.failure).toBe('the login shell ended without printing its environment')
    expect(result.source).toBe('fallback')
  })

  zshIt(`stops at once when aborted${noWindows}`, async () => {
    profile('.zshrc', 'sleep 30')
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 300)
    const started = Date.now()

    const result = await resolveUserEnvironment(options({ signal: abort.signal }))

    expect(result.failure).toBe('aborted')
    expect(Date.now() - started).toBeLessThan(4000)
  })
})
