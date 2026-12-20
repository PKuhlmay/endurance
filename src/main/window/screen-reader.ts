import { readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'

/**
 * Whether the terminals run in screen reader mode (IDE-166): what the user chose in the menu
 * "Darstellung", else whether the system reports a screen reader (`app.isAccessibilitySupportEnabled`).
 */
export const screenReaderMode = (choice: boolean | null, systemReports: boolean): boolean =>
  choice ?? systemReports

/**
 * What to keep when the menu item is switched: null, which follows the system again, if that is
 * what the system says anyway. Otherwise one click would end the following for good.
 */
export const screenReaderChoiceFor = (on: boolean, systemReports: boolean): boolean | null =>
  on === systemReports ? null : on

/** The choice that was saved, or null: no file yet, or nothing usable in it. */
export function readScreenReaderChoice(file: string): boolean | null {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    // No file yet is the normal first start.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error)
    return null
  }
  const found =
    typeof content === 'object' && content !== null
      ? (content as { screenReader?: unknown }).screenReader
      : undefined
  return typeof found === 'boolean' ? found : null
}

export function saveScreenReaderChoice(file: string, screenReader: boolean | null): void {
  try {
    writeFileAtomically(file, `${JSON.stringify({ screenReader }, null, 2)}\n`)
  } catch (error) {
    // The choice then holds until the app quits; nothing else depends on the file.
    console.error(error)
  }
}
