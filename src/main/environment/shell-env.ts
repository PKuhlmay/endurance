import { defaultShell, installFolders, type Platform } from '../platform'

/** Pure parts of the user environment: no processes, no file system. */

export type Env = Record<string, string>

// Variables that describe whatever launched the app (a terminal, `pnpm dev`, a Claude Code
// session). They must not reach git, claude or shells. Whatever the user's profile sets itself
// comes back through the login shell.
const launcherVariables = [
  /^npm_/,
  /^pnpm_config_verify_deps_before_run$/,
  /^PNPM_(PACKAGE_NAME|SCRIPT_SRC_DIR)$/,
  /^INIT_CWD$/,
  /^NODE$/,
  /^NODE_ENV_ELECTRON_VITE$/,
  /^ELECTRON_/,
  /^ENDURANCE_/,
  /^TERM/,
  /^ITERM_/,
  /^LC_TERMINAL/,
  /^(COLUMNS|LINES)$/,
  /^(NO_COLOR|FORCE_COLOR)$/,
  // With CLAUDE_CODE_CHILD_SESSION inherited, `claude` writes no transcript and cannot resume.
  /^(CLAUDE|ANTHROPIC_DEFAULT_)/,
  /^(AI_AGENT|ENABLE_IDE_INTEGRATION)$/,
]

/** Describe the one-off shell that printed the environment, not the user. */
const shellSessionVariables = new Set(['PWD', 'OLDPWD', 'SHLVL', '_'])

// A Claude session also sets these for the commands it runs. Their names say nothing about
// Claude, so they only go if such a session is the launcher.
const claudeSessionMarkers = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']
const claudeSessionVariables = new Set([
  'GIT_EDITOR',
  'DISABLE_AUTOUPDATER',
  'COREPACK_ENABLE_AUTO_PIN',
  'NoDefaultCurrentDirectoryInExePath',
])

const systemPath = '/usr/bin:/bin:/usr/sbin:/sbin'

/** PATH entries that `pnpm run` prepends for the script it starts. */
function withoutPackageScriptPaths(path: string): string {
  return path
    .split(':')
    .filter((entry) => !entry.includes('/node_modules/') && !entry.endsWith('/node-gyp-bin'))
    .join(':')
}

export function cleanLaunchEnv(base: NodeJS.ProcessEnv): Env {
  const fromClaude = claudeSessionMarkers.some((name) => base[name] !== undefined)
  const describesLauncher = (name: string): boolean =>
    launcherVariables.some((pattern) => pattern.test(name)) ||
    (fromClaude && claudeSessionVariables.has(name))
  const env: Env = {}
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || describesLauncher(name)) continue
    env[name] = value
  }
  // electron-vite sets NODE_ENV for its own build; it would change what `pnpm install` does.
  if (base.NODE_ENV_ELECTRON_VITE !== undefined) delete env.NODE_ENV
  if (base.npm_lifecycle_event !== undefined && env.PATH !== undefined) {
    env.PATH = withoutPackageScriptPaths(env.PATH)
  }
  return env
}

/** A UTF-8 locale that really exists on this Mac. macOS has no e.g. `en_DE.UTF-8`. */
export function utf8Locale(systemLocale: string, exists: (locale: string) => boolean): string {
  const [language, ...rest] = systemLocale.split('-')
  const candidate = `${language}_${rest.at(-1)}.UTF-8`
  return rest.length > 0 && exists(candidate) ? candidate : 'en_US.UTF-8'
}

/** Apps launched from Finder get no locale at all; tools would then run in the C locale. */
export function withLocale(
  env: Env,
  systemLocale: string,
  exists: (locale: string) => boolean,
  platform: Platform = 'darwin',
): Env {
  if (env.LANG || env.LC_ALL || env.LC_CTYPE) return env
  // /usr/share/locale lists locales on a Mac; elsewhere it holds translations. C.UTF-8 is there.
  return { ...env, LANG: platform === 'darwin' ? utf8Locale(systemLocale, exists) : 'C.UTF-8' }
}

/**
 * Reads `env -0` output between two markers, so that anything the profile prints is ignored.
 * Returns null while the dump is incomplete or if it is not a usable environment.
 */
export function parseEnvDump(output: string, marker: string): Env | null {
  const end = output.lastIndexOf(marker)
  const start = output.lastIndexOf(marker, end - marker.length)
  if (start < 0 || start === end) return null

  const env: Env = {}
  for (const entry of output.slice(start + marker.length, end).split('\0')) {
    const separator = entry.indexOf('=')
    if (separator <= 0) continue
    const name = entry.slice(0, separator)
    if (!shellSessionVariables.has(name)) env[name] = entry.slice(separator + 1)
  }
  return env.PATH === undefined ? null : env
}

/** The shell to run for the environment: the one of the user, else SHELL, else the system's. */
export function pickShell(
  passwdShell: () => string | null,
  env: Readonly<Record<string, string | undefined>>,
  platform: Platform,
): string {
  let own: string | null = null
  try {
    own = passwdShell()
  } catch {
    // No passwd entry (a container, LDAP): the environment says it as well as it can.
  }
  return own || env.SHELL || defaultShell(platform)
}

/** Used when the login shell fails: the usual install folders, so git, claude and rg are found. */
export function fallbackEnv(env: Env, homeDir: string, platform: Platform): Env {
  const path = [...installFolders(platform, homeDir), ...(env.PATH || systemPath).split(':')]
  return { ...env, PATH: [...new Set(path)].join(':') }
}
