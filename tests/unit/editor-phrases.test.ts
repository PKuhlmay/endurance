import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { germanPhrases } from '../../src/renderer/src/editor/german'

/**
 * Every text that a CodeMirror package shows or reads out is asked for with `state.phrase("…")`
 * (IDE-176). The page is German, so each one needs an entry in `editor/german.ts`; a screen
 * reader would otherwise read English words in a German page. The test reads the phrases out of
 * the packages in use, so a new one after an update fails here and not in the field.
 */
const packages = ['view', 'commands', 'language', 'autocomplete', 'lint', 'search', 'lsp-client']

function phrasesOf(name: string): string[] {
  const source = readFileSync(
    join(__dirname, '../../node_modules/@codemirror', name, 'dist', 'index.js'),
    'utf8',
  )
  // The argument may choose between two ("Folded lines" or "Unfolded lines"), so take every string in it.
  const asked = [...source.matchAll(/phrase\(([^()]*)\)/g)].flatMap((match) =>
    [...(match[1] ?? '').matchAll(/"([^"]+)"/g)].map((text) => text[1] ?? ''),
  )
  // The LSP client words its errors as `plugin.reportError("…")`, which asks for them too.
  const errors = [...source.matchAll(/reportError\("([^"]+)"/g)].map((match) => match[1] ?? '')
  return [...asked, ...errors]
}

describe('the texts of CodeMirror', () => {
  it.each(packages)('has a text for every phrase of @codemirror/%s', (name) => {
    const phrases = [...new Set(phrasesOf(name))]
    expect(phrases.length).toBeGreaterThan(0)
    expect(phrases.filter((phrase) => !(phrase in germanPhrases))).toEqual([])
  })

  it('has no text that is still English', () => {
    for (const [phrase, text] of Object.entries(germanPhrases)) {
      expect(text, phrase).not.toBe('')
      // A German text may repeat a phrase only where the word is the same in both languages.
      if (!['Control character', 'Find'].includes(phrase) && /^[a-z ]+$/.test(phrase)) {
        expect(text, phrase).not.toBe(phrase)
      }
    }
  })
})
