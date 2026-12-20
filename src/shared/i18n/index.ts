/**
 * The texts of the app, in one place for the UI and the main process (IDE-123, IDE-124).
 *
 * A message is a text with `{name}` placeholders, or, when the wording depends on a number, one
 * text per plural form chosen by the placeholder `count`. Keys and placeholders are checked by
 * the compiler: a misspelled key or a missing value is a type error, not a blank in the UI.
 */
import { de } from './de'
import { en } from './en'

/** The languages there are. The German texts are the source: a key is born in `de/`. */
export type Locale = 'de' | 'en'

export const locales: readonly Locale[] = ['de', 'en']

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

const dictionaries: Record<Locale, Readonly<Record<MessageKey, Message>>> = { de, en }

/** Picks the plural form, fills the placeholders. Public for the test; the UI calls `translate`. */
export function render(
  locale: Locale,
  message: Message,
  values: Readonly<Record<string, MessageValue>>,
): string {
  const { plurals, numbers, counts } = formattersOf(locale)
  const text =
    typeof message === 'string'
      ? message
      : plurals.select(Number(values.count)) === 'one'
        ? message.one
        : message.other
  // Most texts have no placeholder, and a template asks for hundreds of them on every render.
  if (!text.includes('{')) return text
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = values[name]
    if (value === undefined) return placeholder
    if (typeof value === 'string') return value
    // Every number of a plural text counts things ("3001 von 3001 Dateien"), so all are grouped alike.
    return typeof message !== 'string' ? counts.format(value) : numbers.format(value)
  })
}

/** Building an `Intl` formatter is slow, so there is one set per language. */
const formatters = new Map<Locale, ReturnType<typeof createFormatters>>()

function createFormatters(locale: Locale) {
  return {
    plurals: new Intl.PluralRules(locale),
    numbers: new Intl.NumberFormat(locale),
    // The count of a plural is how many of something there are ("3001 Dateien"): like the Duden
    // asks for German, it is grouped from five digits on. Other numbers are grouped from four.
    counts: new Intl.NumberFormat(locale, { useGrouping: 'min2' }),
  }
}

function formattersOf(locale: Locale) {
  let found = formatters.get(locale)
  if (!found) {
    found = createFormatters(locale)
    formatters.set(locale, found)
  }
  return found
}

export function translate<K extends MessageKey>(locale: Locale, key: K, ...args: ValueArgs<K>): string {
  return render(locale, dictionaries[locale][key], args[0] ?? {})
}

/** A text of the app that crosses the bridge as its key and values (IDE-124). */
export interface MessageRef<K extends MessageKey = MessageKey> {
  readonly key: K
  readonly values?: Readonly<Record<string, MessageValue>>
}

/**
 * What the main process hands to the UI as a text to show. The app's own texts travel as a
 * `MessageRef`, so the UI writes them in the language that is active when they are shown, also
 * after a change of language. A plain string is the output of a program that is not ours (git, a
 * language server): it is shown as it is.
 */
export type LocalizedText = string | MessageRef

/** The own text for a key and its values, to put into a result that goes over the bridge. */
export function message<K extends MessageKey>(key: K, ...args: ValueArgs<K>): MessageRef<K> {
  const values = args[0]
  return values === undefined ? { key } : { key, values }
}

export function resolve(locale: Locale, text: LocalizedText): string {
  return typeof text === 'string' ? text : render(locale, dictionaries[locale][text.key], text.values ?? {})
}

/** `t(key, values)` bound to a language: what a file that only needs the texts imports. */
export function translator(locale: Locale) {
  return <K extends MessageKey>(key: K, ...args: ValueArgs<K>): string =>
    translate(locale, key, ...args)
}
