/** The number, date and time formats of the git views, one per language, made when first needed. */
import type { Locale } from '../../../shared/i18n'
import { locale } from '../i18n'

/** `read()` gives the value for the active language; it is made once per language. */
export function perLocale<T>(make: (locale: Locale) => T): () => T {
  const made = new Map<Locale, T>()
  return () => {
    const active = locale.value
    let value = made.get(active)
    if (value === undefined) {
      value = make(active)
      made.set(active, value)
    }
    return value
  }
}

export const dayAndTime = perLocale(
  (language) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }),
)

export const dayOnly = perLocale((language) => new Intl.DateTimeFormat(language, { dateStyle: 'medium' }))

export const shortDay = perLocale(
  (language) => new Intl.DateTimeFormat(language, { day: '2-digit', month: '2-digit', year: '2-digit' }),
)

export const relative = perLocale(
  (language) => new Intl.RelativeTimeFormat(language, { numeric: 'auto' }),
)

export const oneDecimal = perLocale(
  (language) => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }),
)

export const wholeNumber = perLocale((language) => new Intl.NumberFormat(language))
