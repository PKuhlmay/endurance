/**
 * What a translation of an area has to be: the same keys as the German file, a text for each, and
 * for a text with plural forms `one` and `other` again. The same placeholders are checked by a
 * unit test (tests/unit/i18n.test.ts).
 */
export type Translated<Area> = {
  readonly [Key in keyof Area]: Area[Key] extends string
    ? string
    : { readonly one: string; readonly other: string }
}
