import { readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'

/**
 * What the updater remembers between runs (IDE-188), in `update.json` of the data folder. There
 * is no settings page: "Automatisch nach Updates suchen" in the menu is the one switch.
 */
export interface UpdateSettings {
  /** Whether the app looks for a new version at the start. */
  auto: boolean
  /** When it last looked, in milliseconds since 1970; an attempt counts, a failed one too. */
  lastCheck: number | null
  /** The version of "Diese Version überspringen". */
  skipped: string | null
}

const defaults: UpdateSettings = { auto: true, lastCheck: null, skipped: null }

/** What was saved; whatever is missing or unusable is the default. */
export function readUpdateSettings(file: string): UpdateSettings {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    // No file yet is the normal first start.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error)
    return { ...defaults }
  }
  const found = (typeof content === 'object' && content !== null ? content : {}) as Record<string, unknown>
  return {
    auto: typeof found.auto === 'boolean' ? found.auto : defaults.auto,
    lastCheck:
      typeof found.lastCheck === 'number' && Number.isFinite(found.lastCheck) ? found.lastCheck : null,
    skipped: typeof found.skipped === 'string' ? found.skipped : null,
  }
}

export function saveUpdateSettings(file: string, settings: UpdateSettings): void {
  try {
    writeFileAtomically(file, `${JSON.stringify(settings, null, 2)}\n`)
  } catch (error) {
    // The settings then hold until the app quits; nothing else depends on the file.
    console.error(error)
  }
}
