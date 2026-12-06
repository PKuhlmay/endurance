import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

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
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch (cleanupError) {
      console.error(cleanupError)
    }
    throw error
  }
}
