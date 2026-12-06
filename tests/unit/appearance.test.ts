import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isAppearance,
  readAppearance,
  saveAppearance,
  windowBackground,
} from '../../src/main/window/appearance'
import { darkTerminalTheme, lightTerminalTheme, terminalThemeFor } from '../../src/renderer/src/terminal/theme'

let folder: string
let file: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'endurance-appearance-'))
  file = join(folder, 'appearance.json')
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('the choice between light and dark', () => {
  it('knows nothing before one was made', () => {
    expect(readAppearance(file)).toBeNull()
  })

  it.each(['system', 'light', 'dark'] as const)('keeps "%s" for the next start', (choice) => {
    saveAppearance(file, choice)
    expect(readAppearance(file)).toBe(choice)
  })

  it('takes the last choice', () => {
    saveAppearance(file, 'dark')
    saveAppearance(file, 'light')
    expect(readAppearance(file)).toBe('light')
  })

  it.each([
    ['not JSON', 'dark'],
    ['an unknown word', '{"appearance":"sepia"}'],
    ['the wrong type', '{"appearance":1}'],
    ['no field', '{}'],
    ['null', 'null'],
  ])('ignores a file with %s', (_name, content) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    writeFileSync(file, content)
    expect(readAppearance(file)).toBeNull()
  })

  it('only accepts the three words', () => {
    expect(['system', 'light', 'dark'].every(isAppearance)).toBe(true)
    expect([undefined, null, '', 'Dark', 'auto', 1].some(isAppearance)).toBe(false)
  })

  it('does not stop the app when the file cannot be written', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const blocker = join(folder, 'a-file')
    writeFileSync(blocker, '')
    // A folder cannot be made below a file.
    expect(() => saveAppearance(join(blocker, 'appearance.json'), 'dark')).not.toThrow()
    expect(console.error).toHaveBeenCalled()
  })

  it('writes plain JSON that can be read by hand', () => {
    saveAppearance(file, 'light')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ appearance: 'light' })
  })
})

describe('what shows before the page has drawn', () => {
  it('is the ground of the light or the dark palette', () => {
    expect(windowBackground(false)).toBe('#F4F5F8')
    expect(windowBackground(true)).toBe('#262626')
  })
})

describe('the terminal colors', () => {
  it('follow the scheme', () => {
    expect(terminalThemeFor(false)).toBe(lightTerminalTheme)
    expect(terminalThemeFor(true)).toBe(darkTerminalTheme)
  })

  it('has the surface of the page as its ground', () => {
    expect(lightTerminalTheme.background).toBe('#FFFFFF')
    expect(darkTerminalTheme.background).toBe('#1E1E1E')
  })

  // The light palette is the one of the design and left as it was.
  it('can be read in the dark: 4.5 to 1 for everything a program prints', () => {
    const luminance = (hex: string): number => {
      const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
        const channel = parseInt(hex.slice(at, at + 2), 16) / 255
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string): number => {
      const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
    }
    // The two blacks are meant to be dim.
    const printed = [
      'foreground',
      'red',
      'green',
      'yellow',
      'blue',
      'magenta',
      'cyan',
      'white',
      'brightRed',
      'brightGreen',
      'brightYellow',
      'brightBlue',
      'brightMagenta',
      'brightCyan',
      'brightWhite',
    ] as const
    for (const name of printed) {
      const color = darkTerminalTheme[name]
      expect(color, name).toBeDefined()
      expect(contrast(color ?? '#000000', darkTerminalTheme.background ?? '#000000'), name).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('the dark palette in tokens.css', () => {
  const css = readFileSync(join(__dirname, '../../src/renderer/src/styles/tokens.css'), 'utf8')
  const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'))
  const light = css.slice(0, css.indexOf('@media (prefers-color-scheme: dark)'))
  const valueIn = (block: string, name: string): string => {
    const found = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)?.[1]
    if (!found) throw new Error(`${name} is not a hex color there`)
    return found
  }
  const channels = (hex: string): number[] =>
    [1, 3, 5].map((at) => {
      const value = parseInt(hex.slice(at, at + 2), 16) / 255
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
  const luminance = (hex: string): number => {
    const [r = 0, g = 0, b = 0] = channels(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: string, b: string): number => {
    const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (high + 0.05) / (low + 0.05)
  }

  it('overrides every color of the light palette that is a plain value', () => {
    const names = (block: string): string[] =>
      [...block.matchAll(/(--color-[a-z0-9-]+):/g)].map((match) => match[1] ?? '')
    const missing = names(light).filter((name) => !names(dark).includes(name))
    expect(missing).toEqual([])
  })

  it.each([
    ['--color-text', '--color-surface', 4.5],
    ['--color-text', '--color-ground', 4.5],
    ['--color-text', '--color-chrome', 4.5],
    ['--color-text', '--color-selection', 4.5],
    ['--color-text-secondary', '--color-surface', 4.5],
    ['--color-text-muted', '--color-surface', 4.5],
    ['--color-text-muted', '--color-ground', 4.5],
    ['--color-text-muted', '--color-chrome', 4.5],
    ['--color-text-muted', '--color-rail', 4.5],
    ['--color-text-muted', '--color-sidebar', 4.5],
    ['--color-accent', '--color-surface', 4.5],
    ['--color-accent', '--color-chrome', 4.5],
    ['--color-error', '--color-surface', 4.5],
    ['--color-error', '--color-chrome', 4.5],
    ['--color-syntax-keyword', '--color-surface', 4.5],
    ['--color-syntax-string', '--color-surface', 4.5],
    ['--color-syntax-comment', '--color-surface', 4.5],
    ['--color-syntax-function', '--color-surface', 4.5],
    ['--color-syntax-type', '--color-surface', 4.5],
    ['--color-line-number', '--color-surface', 4.5],
    ['--color-git-modified', '--color-sidebar', 4.5],
    ['--color-git-added', '--color-sidebar', 4.5],
    ['--color-working', '--color-working-surface', 4.5],
    ['--color-waiting', '--color-waiting-surface', 4.5],
    // The text on a button in the accent color is the surface color.
    ['--color-surface', '--color-accent', 4.5],
    ['--color-surface', '--color-avatar-1', 4.5],
    ['--color-surface', '--color-avatar-2', 4.5],
    ['--color-surface', '--color-avatar-3', 4.5],
    ['--color-surface', '--color-avatar-4', 4.5],
    ['--color-surface', '--color-avatar-5', 4.5],
    ['--color-diff-removed-gutter', '--color-surface', 3],
    ['--color-diff-added-gutter', '--color-surface', 3],
  ])('%s on %s is at least %s to 1', (foreground, background, wanted) => {
    expect(contrast(valueIn(dark, foreground), valueIn(dark, background))).toBeGreaterThanOrEqual(
      wanted,
    )
  })

  it('keeps the text on the lines that changed readable', () => {
    for (const surface of ['--color-diff-removed-surface', '--color-diff-removed-mark', '--color-diff-added-surface', '--color-diff-added-mark']) {
      expect(contrast(valueIn(dark, '--color-text'), valueIn(dark, surface)), surface).toBeGreaterThanOrEqual(4.5)
    }
  })
})
