import { ref } from 'vue'
import {
  resolve,
  translate,
  type Locale,
  type LocalizedText,
  type MessageKey,
  type ValueArgs,
} from '../../shared/i18n'

/** The language of the UI. IDE-125 sets it from the system and from the menu. */
export const locale = ref<Locale>('de')

/**
 * The text for a key, in the active language. Read inside a template, a computed or a watcher it
 * is tracked, so a change of `locale` rewrites what is shown.
 */
export function t<K extends MessageKey>(key: K, ...args: ValueArgs<K>): string {
  return translate(locale.value, key, ...args)
}

/**
 * A text from the main process in the active language. Keep the `LocalizedText` in the store and
 * call this where it is shown, so that a change of language rewrites it.
 */
export function show(text: LocalizedText): string {
  return resolve(locale.value, text)
}
