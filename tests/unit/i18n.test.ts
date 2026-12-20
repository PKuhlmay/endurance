import { describe, expect, it } from 'vitest'
import { message, render, resolve } from '../../src/shared/i18n'
import { areas as deAreas } from '../../src/shared/i18n/de'
import { areas as enAreas } from '../../src/shared/i18n/en'

describe('render', () => {
  it('fills placeholders', () => {
    expect(render('de', 'Datei {name} gespeichert', { name: 'a.ts' })).toBe('Datei a.ts gespeichert')
  })

  it('writes numbers the way the language writes them', () => {
    expect(render('de', '{size} Byte', { size: 1234567 })).toBe('1.234.567 Byte')
  })

  it('picks the plural form by count', () => {
    const message = { one: 'Eine Sitzung', other: '{count} Sitzungen' }
    expect(render('de', message, { count: 1 })).toBe('Eine Sitzung')
    expect(render('de', message, { count: 3 })).toBe('3 Sitzungen')
    expect(render('de', message, { count: 0 })).toBe('0 Sitzungen')
  })

  it('writes the count of a plural four digits long without a separator, as before', () => {
    const message = { one: '{count} Datei', other: '{count} Dateien' }
    expect(render('de', message, { count: 3001 })).toBe('3001 Dateien')
    expect(render('de', message, { count: 12345 })).toBe('12.345 Dateien')
    expect(render('de', '{n} Treffer', { n: 3001 })).toBe('3.001 Treffer')
  })

  it('groups the second number of a plural like its count ("3001 von 3001 Dateien", IDE-190)', () => {
    const message = { one: '{checked} von {count} Datei', other: '{checked} von {count} Dateien' }
    expect(render('de', message, { checked: 3001, count: 3001 })).toBe('3001 von 3001 Dateien')
  })

  it('leaves an unknown placeholder visible instead of hiding it', () => {
    expect(render('de', 'Hallo {name}', {})).toBe('Hallo {name}')
  })
})

describe('a text that crosses the bridge', () => {
  it('keeps the text of a program that is not ours as it is', () => {
    expect(resolve('de', 'fatal: not a git repository')).toBe('fatal: not a git repository')
  })

  it('carries an own text as a key with values, and survives a structured clone', () => {
    const ref = { key: 'common.close' as const }
    expect(structuredClone(message('common.close'))).toEqual(ref)
    expect(message('common.close')).not.toHaveProperty('values')
  })

  it('is written in the language that is active when it is shown', () => {
    expect(resolve('de', message('common.close'))).toBe('Schließen')
  })
})

/** The `{name}` placeholders of a message, sorted; of a plural the ones of both forms together. */
const placeholdersOf = (message: unknown): string[] => {
  const texts = typeof message === 'string' ? [message] : Object.values(message as object)
  const found = texts.flatMap((text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? ''))
  return [...new Set(found)].sort()
}

describe('the English dictionary', () => {
  for (const [area, german] of Object.entries(deAreas)) {
    const english: Record<string, unknown> = enAreas[area as keyof typeof enAreas]

    it(`has the keys of the German area "${area}", no more and no less`, () => {
      expect(Object.keys(english).sort()).toEqual(Object.keys(german).sort())
    })

    it(`keeps the placeholders and the plural forms of the area "${area}"`, () => {
      for (const [key, message] of Object.entries(german)) {
        const translated = english[key]
        expect(typeof translated, key).toBe(typeof message)
        if (typeof message !== 'string') expect(Object.keys(translated as object).sort(), key).toEqual(['one', 'other'])
        expect(placeholdersOf(translated), key).toEqual(placeholdersOf(message))
      }
    })

    it(`has no empty text in the area "${area}"`, () => {
      for (const [key, message] of Object.entries(english)) {
        const texts = typeof message === 'string' ? [message] : Object.values(message as object)
        for (const text of texts) expect((text as string).trim(), key).not.toBe('')
      }
    })
  }

  it('writes a plural the English way', () => {
    const message = { one: 'One session', other: '{count} sessions' }
    expect(render('en', message, { count: 1 })).toBe('One session')
    expect(render('en', message, { count: 2 })).toBe('2 sessions')
    expect(render('en', '{size} bytes', { size: 1234567 })).toBe('1,234,567 bytes')
  })
})

describe('the German dictionary', () => {
  it('keeps every key in the file of its area', () => {
    for (const [area, messages] of Object.entries(deAreas)) {
      for (const key of Object.keys(messages)) expect(key.startsWith(`${area}.`)).toBe(true)
    }
  })

  it('has no key in two areas', () => {
    const keys = Object.values(deAreas).flatMap((messages) => Object.keys(messages))
    expect(new Set(keys).size).toBe(keys.length)
  })
})
