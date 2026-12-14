/** Which program a Claude session runs, and how. Decided here, never by the UI. */
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { currentPlatform, type Platform } from '../platform'
import type { Program } from '../terminal'
import type { ClaudeSessionRecord } from './records'

/**
 * How long claude may take after the hangup before it is killed: time to save, and for the
 * `SessionEnd` hooks to run, which a shell would not get.
 */
const claudeGraceMs = 5000

/**
 * The absolute path of `claude` in this PATH, or null if it is not installed. On Windows it is
 * the program of the native installer or the script that npm writes (IDE-120).
 */
export async function findClaude(
  path: string | undefined,
  platform: Platform = currentPlatform(),
): Promise<string | null> {
  const windows = platform === 'win32'
  const names = windows ? ['claude.exe', 'claude.cmd'] : ['claude']
  for (const folder of (path ?? '').split(windows ? ';' : ':')) {
    // A relative entry would mean a folder of the project, which must not decide what runs.
    if (!(windows ? win32 : posix).isAbsolute(folder)) continue
    // The Claude desktop app leaves a `Claude.exe` here that is not Claude Code.
    if (windows && /[\\/]WindowsApps[\\/]*$/i.test(folder)) continue
    for (const name of names) {
      const file = join(folder, name)
      try {
        if (!(await stat(file)).isFile()) continue
        await access(file, constants.X_OK)
        return file
      } catch {
        // Not here, or not to be run.
      }
    }
  }
  return null
}

/**
 * Claude for one session, unchanged and with the user's environment as it is. Arguments that
 * Endurance gives claude are added here.
 */
export function claudeProgram(
  file: string,
  session: ClaudeSessionRecord,
  /** The hooks of this start (`status/hook-settings.ts`), or null to start without. */
  settingsFile: string | null,
): Program {
  return {
    file,
    // `--settings` adds to the user's own settings. A file: inline JSON would fill the process
    // list. It is given again on a resume: claude does not restore its launch flags.
    args: [
      session.resume ? '--resume' : '--session-id',
      session.claudeSessionId,
      ...(settingsFile ? ['--settings', settingsFile] : []),
    ],
    title: 'Claude',
    cwd: session.folder,
    graceMs: claudeGraceMs,
    claudeSession: () => session.title,
  }
}
