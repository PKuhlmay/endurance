import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Makes the rename itself durable: without this a power cut can bring back the old file. Not
 * possible on Windows, where a folder cannot be opened; failing is no reason to throw, since the
 * file is in place.
 */
function syncFolder(folder: string): void {
  if (process.platform === 'win32') return
  try {
    const handle = openSync(folder, 'r')
    try {
      fsyncSync(handle)
    } finally {
      closeSync(handle)
    }
  } catch (error) {
    console.error(error)
  }
}

/**
 * Writes next to the file and then renames over it, so a crash never leaves half a file.
 * Synchronous, so that it can run while the app quits. Throws if the file stays as it was.
 *
 * The files are the data folder's: the Jira account, the open projects and their paths. They are
 * for the user alone (0600, and 0700 for a folder made on the way), and so is a file that was
 * open to others before: the rename puts the new file's mode in its place, where changing the
 * mode of the old one could fail. The temporary name cannot be guessed and is created with `wx`,
 * so a link put there by somebody else is never followed (IDE-142). Windows has no such modes.
 */
export function writeFileAtomically(file: string, content: string): void {
  const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(temporary, content, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temporary, file)
    syncFolder(dirname(file))
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch (cleanupError) {
      console.error(cleanupError)
    }
    throw error
  }
}
