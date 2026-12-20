import { describe, expect, it } from 'vitest'
import { windowTitle } from '../../src/renderer/src/window-title'

describe('the title of the window (IDE-175)', () => {
  it('names the file, the project and the app, in that order, with the name of the file only', () => {
    expect(windowTitle('/Users/someone/dev/weather/src/main.ts', 'weather')).toBe(
      'main.ts — weather — Endurance',
    )
    expect(windowTitle('C:\\dev\\weather\\src\\main.ts', 'weather')).toBe('main.ts — weather — Endurance')
  })

  it('names the project when no file is open', () => {
    expect(windowTitle(null, 'weather')).toBe('weather — Endurance')
  })

  it('is the name of the app when there is no project', () => {
    expect(windowTitle(null, null)).toBe('Endurance')
    expect(windowTitle('/a/b.ts', null)).toBe('Endurance')
  })
})
