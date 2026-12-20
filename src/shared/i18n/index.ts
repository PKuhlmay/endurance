/**
 * The texts of the app, in one place for the UI and the main process (IDE-123, IDE-124).
 *
 * A message is a text with `{name}` placeholders, or, when the wording depends on a number, one
 * text per plural form chosen by the placeholder `count`. Keys and placeholders are checked by
 * the compiler: a misspelled key or a missing value is a type error, not a blank in the UI.
 */
import { de } from './de'

/** The languages there are. English joins with IDE-125. */
export type Locale = 'de'

export const locales: readonly Locale[] = ['de']

/** `one` is used when the plural rules of the language call `count` singular, `other` otherwise. */
export type Message = string | { readonly one: string; readonly other: string }

export type Dictionary = typeof de

export type MessageKey = keyof Dictionary

type TextOf<M> = M extends string ? M : M extends { readonly other: infer O extends string } ? O : never

type PlaceholdersOf<Text extends string> = Text extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlaceholdersOf<Rest>
  : never

/** What a placeholder can be filled with: numbers are written the way the language writes them. */
export type MessageValue = string | number

/** The values a message needs; `count` is a number when the message has plural forms. */
export type Values<K extends MessageKey> = Dictionary[K] extends string
  ? { readonly [Name in PlaceholdersOf<Dictionary[K]>]: MessageValue }
  : { readonly [Name in PlaceholdersOf<TextOf<Dictionary[K]>> | 'count']: MessageValue } & {
      readonly count: number
    }

/** No values for a message without placeholders, the values as the one argument otherwise. */
export type ValueArgs<K extends MessageKey> = [PlaceholdersOf<TextOf<Dictionary[K]>>] extends [never]
  ? Dictionary[K] extends string
    ? []
    : [values: Values<K>]
  : [values: Values<K>]

const dictionaries: Record<Locale, Readonly<Record<MessageKey, Message>>> = { de }

/** Picks the plural form, fills the placeholders. Public for the test; the UI calls `translate`. */
export function render(
  locale: Locale,
  message: Message,
  values: Readonly<Record<string, MessageValue>>,
): string {
  let text: string
  if (typeof message === 'string') {
    text = message
  } else {
    const count = Number(values.count)
    text = new Intl.PluralRules(locale).select(count) === 'one' ? message.one : message.other
  }
  const numbers = new Intl.NumberFormat(locale)
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = values[name]
    if (value === undefined) return placeholder
    return typeof value === 'number' ? numbers.format(value) : value
  })
}

export function translate<K extends MessageKey>(locale: Locale, key: K, ...args: ValueArgs<K>): string {
  return render(locale, dictionaries[locale][key], args[0] ?? {})
}

/** `t(key, values)` bound to a language: what a file that only needs the texts imports. */
export function translator(locale: Locale) {
  return <K extends MessageKey>(key: K, ...args: ValueArgs<K>): string =>
    translate(locale, key, ...args)
}
