import {
  resolve,
  translate,
  type Locale,
  type LocalizedText,
  type MessageKey,
  type ValueArgs,
} from '../shared/i18n'

/** The language of the native texts: the menu, the dialogs. IDE-125 sets it from the system and the menu. */
let active: Locale = 'de'

export const mainLocale = (): Locale => active

export function setMainLocale(locale: Locale): void {
  active = locale
}

/** A text that the main process shows itself, in the active language: menu, native dialog. */
export function t<K extends MessageKey>(key: K, ...args: ValueArgs<K>): string {
  return translate(active, key, ...args)
}

/** A text of a result as words, for the main process's own use (a log line, a native dialog). */
export const textOf = (text: LocalizedText): string => resolve(active, text)
