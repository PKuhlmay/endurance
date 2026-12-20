/**
 * Which language the app speaks is a choice: one of its languages, or "system", which follows
 * the language of the machine (IDE-125). Like the appearance (IDE-57) the choice is the menu's;
 * the UI only learns the `Locale` that comes out of it.
 */
import { locales, type Locale } from './index'

export type LanguageChoice = 'system' | Locale

/** What is used when nothing else tells: the app was German first. */
export const defaultLocale: Locale = 'de'

/**
 * Each language written in itself, so that it can be found whatever language is active now. A new
 * `Locale` is a type error here until its name is added.
 */
export const languageNames: Readonly<Record<Locale, string>> = { de: 'Deutsch', en: 'English' }

/** The choices in the order of the menu. */
export const languageChoices: readonly LanguageChoice[] = ['system', ...locales]

export const isLanguageChoice = (value: unknown): value is LanguageChoice =>
  languageChoices.some((choice) => choice === value)

/**
 * The language to speak. A chosen language is used as it is. "System" takes the first of the
 * machine's preferred languages that the app has (`de-DE` and `de_AT` are German); if none is,
 * English, and German where there is no English. `available` is a parameter for the test only.
 */
export function resolveLocale(
  choice: LanguageChoice,
  systemLanguages: readonly string[],
  available: readonly Locale[] = locales,
): Locale {
  const has = (tag: string): Locale | undefined => available.find((locale) => locale === tag)
  const fallback = (): Locale => has('en') ?? available[0] ?? defaultLocale
  if (choice !== 'system') return has(choice) ?? fallback()
  for (const language of systemLanguages) {
    const [primary = ''] = language.toLowerCase().split(/[-_]/)
    const found = has(primary)
    if (found) return found
  }
  return fallback()
}
