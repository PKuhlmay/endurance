import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useFontsStore } from '../../src/renderer/src/stores/fonts'
import { fontSizeLimits } from '../../src/shared/state'

describe('font sizes (IDE-175)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('start at the size of the design, 13 px, for the editor and the terminals', () => {
    expect(useFontsStore().sizes).toEqual({ editor: 13, terminal: 13 })
  })

  it('grow and shrink one target by a pixel per step, and tell the new size', () => {
    const fonts = useFontsStore()

    expect(fonts.change('editor', 1)).toBe(14)
    expect(fonts.change('editor', 2)).toBe(16)
    expect(fonts.change('terminal', -1)).toBe(12)
    expect(fonts.sizes).toEqual({ editor: 16, terminal: 12 })
  })

  it('stop at the limits', () => {
    const fonts = useFontsStore()

    expect(fonts.change('terminal', 100)).toBe(fontSizeLimits.max)
    expect(fonts.change('terminal', 1)).toBe(fontSizeLimits.max)
    expect(fonts.change('editor', -100)).toBe(fontSizeLimits.min)
    expect(fonts.sizes).toEqual({ editor: fontSizeLimits.min, terminal: fontSizeLimits.max })
  })

  it('go back to the default size for one target only', () => {
    const fonts = useFontsStore()
    fonts.change('editor', 5)
    fonts.change('terminal', -3)

    expect(fonts.reset('editor')).toBe(13)

    expect(fonts.sizes).toEqual({ editor: 13, terminal: 10 })
  })

  it('take saved sizes over, within the limits, and leave out what is not a size', () => {
    const fonts = useFontsStore()

    fonts.take({ editor: 20, terminal: 9 })
    expect(fonts.sizes).toEqual({ editor: 20, terminal: 9 })

    fonts.take({ editor: 500, terminal: Number.NaN })
    expect(fonts.sizes).toEqual({ editor: fontSizeLimits.max, terminal: 13 })
  })
})
