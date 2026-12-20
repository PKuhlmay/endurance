import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { changeFont, fontTargetAt, isFontCommand } from '../../src/renderer/src/font-commands'
import { useFontsStore } from '../../src/renderer/src/stores/fonts'

/** An element that is inside the terminal, or not. */
const inTerminal = { closest: (selector: string) => (selector === '.xterm' ? {} : null) }
const elsewhere = { closest: () => null }

describe('the font size from the menu (IDE-175)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('acts on the terminal when the focus is in one, on the editor everywhere else', () => {
    expect(fontTargetAt(inTerminal)).toBe('terminal')
    expect(fontTargetAt(elsewhere)).toBe('editor')
    expect(fontTargetAt(null)).toBe('editor')
  })

  it('makes the font of that target larger, smaller or the default again, and says which and how large', () => {
    const fonts = useFontsStore()

    expect(changeFont('fontLarger', elsewhere, fonts)).toEqual({ target: 'editor', size: 14 })
    expect(changeFont('fontLarger', inTerminal, fonts)).toEqual({ target: 'terminal', size: 14 })
    expect(changeFont('fontSmaller', inTerminal, fonts)).toEqual({ target: 'terminal', size: 13 })
    expect(changeFont('fontSmaller', inTerminal, fonts)).toEqual({ target: 'terminal', size: 12 })
    expect(changeFont('fontReset', inTerminal, fonts)).toEqual({ target: 'terminal', size: 13 })
    // The editor kept its size through all of it.
    expect(fonts.sizes).toEqual({ editor: 14, terminal: 13 })
  })

  it('knows its three commands', () => {
    expect(['fontLarger', 'fontSmaller', 'fontReset', 'save'].map(isFontCommand)).toEqual([
      true,
      true,
      true,
      false,
    ])
  })
})
