import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    // A token that only points at another one (`var(…)`) follows its palette by itself.
    const names = (block: string): string[] =>
      [...block.matchAll(/(--color-[a-z0-9-]+): *(?! |var\()/g)].map((match) => match[1] ?? '')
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

const rendererSource = join(__dirname, '../../src/renderer/src')
const tokensFile = join(rendererSource, 'styles/tokens.css')

/** Every .vue, .ts and .css file below a folder. */
function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(vue|ts|css)$/.test(entry.name) ? [path] : []
  })
}

describe('colors beside the palette (IDE-161)', () => {
  // Written out: a hex color, or a function that makes one. The comments are not looked at.
  const written = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/
  const allowed = [tokensFile, join(rendererSource, 'terminal/theme.ts')]

  it('are only in tokens.css and in terminal/theme.ts, which xterm.js needs as values', () => {
    const found = sourceFiles(rendererSource)
      .filter((path) => !allowed.includes(path))
      .flatMap((path) => {
        const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')
        return code
          .split('\n')
          .filter((line) => written.test(line))
          .map((line) => `${path.slice(rendererSource.length + 1)}: ${line.trim()}`)
      })
    expect(found).toEqual([])
  })

  /** What a token says in one palette; a token that points at another one is followed. */
  const palette = (dark: boolean): Record<string, string> => {
    const css = readFileSync(tokensFile, 'utf8')
    const split = css.indexOf('@media (prefers-color-scheme: dark)')
    const read = (text: string): Record<string, string> =>
      Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]))
    const light = read(css.slice(0, split))
    return dark ? { ...light, ...read(css.slice(split)) } : light
  }
  const resolve = (tokens: Record<string, string>, name: string): string => {
    let value = tokens[name] ?? ''
    for (let depth = 0; depth < 5 && value.startsWith('var('); depth += 1) {
      value = tokens[value.slice(4, -1).trim()] ?? ''
    }
    return value.toUpperCase()
  }

  describe.each([
    ['light', false, lightTerminalTheme],
    ['dark', true, darkTerminalTheme],
  ] as const)('the terminal in the %s palette', (_name, isDark, theme) => {
    const tokens = palette(isDark)

    // The base colors of the terminal repeat tokens, and a change of the token must not be missed.
    it.each([
      ['background', '--color-surface'],
      ['foreground', '--color-text'],
      ['cursor', '--color-text'],
      ['cursorAccent', '--color-surface'],
      ['selectionInactiveBackground', '--color-selection'],
      ['blue', '--color-git-modified'],
      ['green', '--color-git-added'],
      ['magenta', '--color-syntax-keyword'],
    ] as const)('%s is %s', (key, token) => {
      expect(theme[key]?.toUpperCase()).toBe(resolve(tokens, token))
    })
  })

  const luminance = (hex: string): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
      const value = parseInt(hex.slice(at, at + 2), 16) / 255
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a: string, b: string): number => {
    const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (high + 0.05) / (low + 0.05)
  }
  const hue = (hex: string): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    const max = Math.max(r, g, b)
    const delta = max - Math.min(r, g, b)
    if (delta === 0) return 0
    const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
    return (sector * 60 + 360) % 360
  }
  const fileKinds = [
    'ts', 'js', 'vue', 'json', 'markdown', 'style', 'scss', 'html', 'config', 'test', 'shell',
    'docker', 'red', 'image', 'npm', 'pnpm', 'git', 'python', 'swift', 'sql',
  ]

  describe.each([
    ['light', false],
    ['dark', true],
  ] as const)('the meaning and chart tokens in the %s palette', (_name, isDark) => {
    const tokens = palette(isDark)
    const color = (name: string): string => resolve(tokens, `--color-${name}`)

    it.each([
      ['info', 'info-surface'],
      ['success', 'success-surface'],
      ['error', 'error-surface'],
      ['success', 'chrome'],
      ['success', 'sidebar'],
      ['info', 'chrome'],
    ])('%s on %s is at least 4.5 to 1', (foreground, background) => {
      expect(ratio(color(foreground), color(background))).toBeGreaterThanOrEqual(4.5)
    })

    it.each(['chart-1', 'chart-2', 'chart-3'])('%s is 3 to 1 on the surface', (name) => {
      expect(ratio(color(name), color('surface'))).toBeGreaterThanOrEqual(3)
    })

    it('has a "done" teal that is apart from the green of a working session', () => {
      const apart = Math.abs(hue(color('success')) - hue(color('working-mark')))
      expect(Math.min(apart, 360 - apart)).toBeGreaterThanOrEqual(20)
      expect(color('success-surface')).not.toBe(color('working-surface'))
    })

    it('has the folder at 3 to 1 on the sidebar', () => {
      expect(ratio(color('file-folder'), color('sidebar'))).toBeGreaterThanOrEqual(3)
    })

    it.each(fileKinds)('has a file badge %s', (kind) => {
      expect(color(`file-${kind}`)).toMatch(/^#[0-9A-F]{6}$/)
    })
  })

  // IDE-174: what carries a meaning on its own needs 4.5 to 1 as text and 3 to 1 as a mark.
  describe.each([
    ['light', false],
    ['dark', true],
  ] as const)('the contrasts of IDE-174 in the %s palette', (_name, isDark) => {
    const tokens = palette(isDark)
    const color = (name: string): string => resolve(tokens, `--color-${name}`)

    it.each(['sidebar', 'surface', 'selection', 'hover'])('an ignored name is 4.5 to 1 on %s', (surface) => {
      expect(ratio(color('git-ignored'), color(surface))).toBeGreaterThanOrEqual(4.5)
    })

    it('keeps an ignored name quieter than the text of the sidebar', () => {
      expect(ratio(color('git-ignored'), color('sidebar'))).toBeLessThan(ratio(color('text'), color('sidebar')))
    })

    it.each([
      ['syntax-keyword', 'selection'],
      ['syntax-string', 'selection'],
      ['syntax-comment', 'selection'],
      ['syntax-function', 'selection'],
      ['syntax-type', 'selection'],
      ['line-number', 'selection'],
    ])('%s is 4.5 to 1 on %s', (foreground, surface) => {
      expect(ratio(color(foreground), color(surface))).toBeGreaterThanOrEqual(4.5)
    })

    it.each(['surface', 'sidebar', 'ground', 'chrome', 'rail', 'hover'])(
      'the border of a field is 3 to 1 on %s',
      (surface) => {
        expect(ratio(color('field-border'), color(surface))).toBeGreaterThanOrEqual(3)
      },
    )

    // The mark of a chosen row or a pressed button (a bar or a ring in the accent color) has to
    // show against the surface that the chosen one has and against the plain sidebar.
    it.each(['selection', 'hover', 'sidebar', 'surface', 'rail'])(
      'the mark of a chosen entry is 3 to 1 on %s',
      (surface) => {
        expect(ratio(color('accent'), color(surface))).toBeGreaterThanOrEqual(3)
      },
    )
  })

  // The places that say "chosen", "pressed" or "current" carry a mark besides the color.
  it.each([
    ['components/files/FileTree.vue', '.row--selected,'],
    ['components/git/ChangeList.vue', '.row:focus-within {'],
    ['components/git/LogList.vue', '.row--chosen {'],
    ['components/git/WorktreeRow.vue', '.row--selected {'],
    ['components/git/WorktreeBranches.vue', '.branch--current {'],
    ['components/git/BranchPicker.vue', '.option--current {'],
    ['components/search/QuickOpen.vue', '.option--current {'],
    ['components/search/ResultList.vue', '.hit--current,'],
    ['components/problems/ProblemsPane.vue', '.problem--current,'],
    ['components/start/RecentList.vue', ".recent-row[aria-selected='true'] {"],
    ['components/layout/ToolRail.vue', "button[aria-pressed='true'] {"],
    ['components/git/WorktreesButton.vue', "button[aria-pressed='true'] {"],
    ['components/editor/ViewSwitch.vue', "button[aria-pressed='true'] {"],
    ['styles/controls.css', ".button[aria-pressed='true'] {"],
    ['styles/controls.css', ".icon-button[aria-pressed='true'] {"],
  ])('%s marks the chosen one besides its color (%s)', (file, selector) => {
    const code = readFileSync(join(rendererSource, file), 'utf8')
    const start = code.indexOf(`\n${selector}`)
    expect(start, `${selector} is not in ${file}`).toBeGreaterThanOrEqual(0)
    // From the selector to the end of the rule that follows it.
    const rule = code.slice(start, code.indexOf('}', code.indexOf('{', start)))
    expect(rule).toMatch(/box-shadow: var\(--mark-chosen-(bar|ring)\)/)
  })

  // IDE-176: the part of a hit that matched is not told by its background alone.
  it('marks the match in a search hit by more than its color', () => {
    const code = readFileSync(join(rendererSource, 'components/search/ResultList.vue'), 'utf8')
    const start = code.indexOf('\nmark {')
    expect(start, 'no rule for mark in ResultList.vue').toBeGreaterThanOrEqual(0)
    const rule = code.slice(start, code.indexOf('}', start))
    expect(rule).toMatch(/text-decoration: underline/)
    expect(rule).toMatch(/font-weight: (600|700)/)
  })

  // A frame around the editor and the terminal says which of them has the keys.
  it.each([
    ['editor/theme.ts', '&.cm-focused::after'],
    ['components/terminal/TerminalView.vue', '.terminal-view:focus-within::after'],
  ])('%s draws a frame at the focused area (%s)', (file, selector) => {
    const code = readFileSync(join(rendererSource, file), 'utf8')
    expect(code).toContain(selector)
  })

  // The letter of a badge: in the dark palette each badge is light, with a dark letter, and shows
  // on the sidebar. (The light palette keeps the colors of the design, with a white letter.)
  it.each(fileKinds)('the dark badge %s carries its letter at 4.5 to 1 and shows on the sidebar', (kind) => {
    const tokens = palette(true)
    const badge = resolve(tokens, `--color-file-${kind}`)
    expect(ratio(resolve(tokens, '--color-file-badge-text'), badge)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(badge, resolve(tokens, '--color-sidebar'))).toBeGreaterThanOrEqual(3)
  })
})
