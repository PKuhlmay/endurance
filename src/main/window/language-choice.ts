import { readFileSync } from 'node:fs'
import type { App } from 'electron'
import { isLanguageChoice, type LanguageChoice } from '../../shared/i18n/choice'
import { writeFileAtomically } from '../atomic-write'

/** The choice that was saved, or null: no file yet, or nothing usable in it. */
export function readLanguageChoice(file: string): LanguageChoice | null {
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
      ? (content as { language?: unknown }).language
      : undefined
  return isLanguageChoice(found) ? found : null
}

export function saveLanguageChoice(file: string, language: LanguageChoice): void {
  try {
    writeFileAtomically(file, `${JSON.stringify({ language }, null, 2)}\n`)
  } catch (error) {
    // The choice then holds until the app quits; nothing else depends on the file.
    console.error(error)
  }
}

/**
 * The languages of the machine, the preferred one first. Only a ready app knows them. Without a
 * list (an unusual system) the language of the app's own locale stands in.
 */
export function systemLanguagesOf(
  app: Pick<App, 'getPreferredSystemLanguages' | 'getLocale'>,
): string[] {
  const preferred = app.getPreferredSystemLanguages()
  return preferred.length > 0 ? preferred : [app.getLocale()]
}
