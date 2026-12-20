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
 */
export function writeFileAtomically(file: string, content: string): void {
  const temporary = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temporary, content, { flush: true })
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
