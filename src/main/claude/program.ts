/** Which program a Claude session runs, and how. Decided here, never by the UI. */
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Program } from '../terminal'
import type { ClaudeSessionRecord } from './records'

/**
 * How long claude may take after the hangup before it is killed: time to save, and for the
 * `SessionEnd` hooks to run, which a shell would not get.
 */
const claudeGraceMs = 5000

/** The absolute path of `claude` in this PATH, or null if it is not installed. */
export async function findClaude(path: string | undefined): Promise<string | null> {
  for (const folder of (path ?? '').split(':')) {
    // A relative entry would mean a folder of the project, which must not decide what runs.
    if (!isAbsolute(folder)) continue
    const file = join(folder, 'claude')
    try {
      if (!(await stat(file)).isFile()) continue
      await access(file, constants.X_OK)
      return file
    } catch {
      // Not here, or not to be run.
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
