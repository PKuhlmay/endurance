import { describe, expect, it } from 'vitest'
import { render } from '../../src/shared/i18n'
import { areas } from '../../src/shared/i18n/de'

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

  it('leaves an unknown placeholder visible instead of hiding it', () => {
    expect(render('de', 'Hallo {name}', {})).toBe('Hallo {name}')
  })
})

describe('the German dictionary', () => {
  it('keeps every key in the file of its area', () => {
    for (const [area, messages] of Object.entries(areas)) {
      for (const key of Object.keys(messages)) expect(key.startsWith(`${area}.`)).toBe(true)
    }
  })

  it('has no key in two areas', () => {
    const keys = Object.values(areas).flatMap((messages) => Object.keys(messages))
    expect(new Set(keys).size).toBe(keys.length)
  })
})
