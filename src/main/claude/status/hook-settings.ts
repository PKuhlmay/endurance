/**
 * What claude is given with `--settings`, so that its hooks report to Endurance. claude adds
 * these hooks to the user's own; no settings file of the user or a project is touched.
 *
 * Where the token is: only in the curl config, a file that only the user can read. Neither the
 * arguments of claude (the path of the settings) nor those of the shell and curl that run a
 * hook (the path of the config) hold it, so it does not show in the process list. A program
 * that runs as the user can read the file and could report a false status; that is accepted.
 */

import type { Platform } from '../../platform'

/** The events that the status is made of. Each one costs claude a run of curl. */
export const subscribedHookEvents: readonly string[] = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PermissionDenied',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'Notification',
  'Stop',
  'StopFailure',
  'SubagentStart',
  'SubagentStop',
  'Elicitation',
  'ElicitationResult',
]

/** In seconds, for claude. curl gives up long before. */
const hookTimeout = 5
/** How long claude may have to wait for Endurance, per hook. */
const curlSeconds = 1

/** With `args`, claude starts `command` itself; without, a shell reads it. */
export interface HookCommand {
  type: 'command'
  command: string
  args?: string[]
  timeout: number
}

export interface HookSettings {
  hooks: Record<string, { hooks: HookCommand[] }[]>
}

const endpointPattern = /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-z]+$/

/** The content of the file that tells curl where to post. */
export function buildCurlConfig(url: string): string {
  // Anything else could add options to the file, or send the payloads elsewhere.
  if (!endpointPattern.test(url)) throw new Error('Refusing an unexpected hook endpoint')
  return `url = "${url}"\n`
}

/** One word for a POSIX shell, whatever is in it. */
const shellWord = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/**
 * Posts the payload that claude puts on stdin. It has to say nothing, because claude reads what
 * some hooks print, and to succeed, also when Endurance is gone or does not answer.
 */
export function buildHookCommand(curlConfigFile: string, curl = 'curl'): string {
  return [
    // A found curl is named by its place: claude runs the hook in the project, where a relative
    // entry of the PATH would lead to a program of that name (IDE-134).
    curl === 'curl' ? curl : shellWord(curl),
    // -q has to come first: without it curl reads the user's .curlrc.
    '-q --silent --output /dev/null',
    "--noproxy '*'",
    `--connect-timeout ${curlSeconds} --max-time ${curlSeconds}`,
    // The empty "Expect" keeps curl from waiting before it sends a large payload.
    "--header 'Content-Type: application/json' --header 'Expect:'",
    '--data-binary @-',
    `--config ${shellWord(curlConfigFile)}`,
    '>/dev/null 2>&1 || true',
  ].join(' ')
}

/**
 * The same on Windows, where the shell of a hook depends on what is installed (Git Bash or
 * PowerShell): the curl of Windows is started directly, without any (IDE-120).
 */
function windowsHook(curlConfigFile: string, systemRoot: string): HookCommand {
  return {
    type: 'command',
    command: `${systemRoot}\\System32\\curl.exe`,
    args: [
      '-q',
      '--silent',
      '--output',
      'NUL',
      '--noproxy',
      '*',
      '--connect-timeout',
      String(curlSeconds),
      '--max-time',
      String(curlSeconds),
      '--header',
      'Content-Type: application/json',
      '--header',
      'Expect:',
      '--data-binary',
      '@-',
      '--config',
      curlConfigFile,
    ],
    timeout: hookTimeout,
  }
}

export function buildHookSettings(
  curlConfigFile: string,
  platform: Platform = 'darwin',
  systemRoot = 'C:\\Windows',
  curl = 'curl',
): HookSettings {
  const hook: HookCommand =
    platform === 'win32'
      ? windowsHook(curlConfigFile, systemRoot)
      : { type: 'command', command: buildHookCommand(curlConfigFile, curl), timeout: hookTimeout }
  return {
    hooks: Object.fromEntries(subscribedHookEvents.map((event) => [event, [{ hooks: [hook] }]])),
  }
}
