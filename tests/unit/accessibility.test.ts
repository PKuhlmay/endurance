// Keyboard way around the window (IDE-167) and screen readers in the terminals (IDE-166): the
// parts that need no window. The terminals and the focus are tested in the built app.
import type { ITheme } from '@xterm/xterm'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import {
  readScreenReaderChoice,
  saveScreenReaderChoice,
  screenReaderChoiceFor,
  screenReaderMode,
} from '../../src/main/window/screen-reader'
import { areaOf, areaOrder, nextArea, type AreaId } from '../../src/renderer/src/components/layout/area-focus'
import { navigationKey, stepAround } from '../../src/renderer/src/navigation-keys'
import { darkTerminalTheme, lightTerminalTheme } from '../../src/renderer/src/terminal/theme'

const key = (
  name: string,
  modifiers: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey', boolean>> = {},
) => ({ key: name, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...modifiers })

describe('the keys that move around the window', () => {
  it('maps F6, Ctrl+Tab and Ctrl+PageUp/PageDown, and nothing near them', () => {
    expect(navigationKey(key('F6'))).toBe('next-area')
    expect(navigationKey(key('F6', { shiftKey: true }))).toBe('previous-area')
    expect(navigationKey(key('Tab', { ctrlKey: true }))).toBe('next-file-tab')
    expect(navigationKey(key('Tab', { ctrlKey: true, shiftKey: true }))).toBe('previous-file-tab')
    expect(navigationKey(key('PageDown', { ctrlKey: true }))).toBe('next-project')
    expect(navigationKey(key('PageUp', { ctrlKey: true }))).toBe('previous-project')

    // Tab alone is the program's, and ⌘ and ⌥ keep their own places.
    expect(navigationKey(key('Tab'))).toBeNull()
    expect(navigationKey(key('Tab', { shiftKey: true }))).toBeNull()
    expect(navigationKey(key('F6', { ctrlKey: true }))).toBeNull()
    expect(navigationKey(key('F6', { metaKey: true }))).toBeNull()
    expect(navigationKey(key('F6', { altKey: true }))).toBeNull()
    expect(navigationKey(key('Tab', { ctrlKey: true, altKey: true }))).toBeNull()
    expect(navigationKey(key('PageDown'))).toBeNull()
    expect(navigationKey(key('PageDown', { metaKey: true }))).toBeNull()
    expect(navigationKey(key('PageDown', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(navigationKey(key('p', { ctrlKey: true }))).toBeNull()
  })

  it('goes round a list, and starts at an end when it is not in it', () => {
    expect(stepAround(['a', 'b', 'c'], 'a', 1)).toBe('b')
    expect(stepAround(['a', 'b', 'c'], 'c', 1)).toBe('a')
    expect(stepAround(['a', 'b', 'c'], 'a', -1)).toBe('c')
    expect(stepAround(['a', 'b', 'c'], null, 1)).toBe('a')
    expect(stepAround(['a', 'b', 'c'], null, -1)).toBe('c')
    expect(stepAround(['a', 'b', 'c'], 'x', -1)).toBe('c')
    expect(stepAround([], 'a', 1)).toBeNull()
    expect(stepAround(['a'], 'a', 1)).toBe('a')
  })
})

describe('the areas of the window', () => {
  const all = (): boolean => true

  it('goes to the next and the previous area, round the window', () => {
    expect(nextArea('files', 1, all)).toBe('changes')
    expect(nextArea('files', -1, all)).toBe('tool-rail')
    expect(nextArea('status-bar', 1, all)).toBe('project-tabs')
    expect(nextArea('project-tabs', -1, all)).toBe('status-bar')
    expect(nextArea(null, 1, all)).toBe(areaOrder[0])
    expect(nextArea(null, -1, all)).toBe(areaOrder.at(-1))
  })

  it('skips an area that has nothing to focus, such as a hidden terminal', () => {
    const without = (...gone: AreaId[]) => (area: AreaId) => !gone.includes(area)
    expect(nextArea('editor', 1, without('terminal'))).toBe('git-log')
    expect(nextArea('editor', 1, without('terminal', 'git-log'))).toBe('claude')
    expect(nextArea('claude', -1, without('git-log', 'terminal'))).toBe('editor')
    expect(nextArea('editor', 1, () => false)).toBeNull()
    // The area that has the focus is the last choice, not the first.
    expect(nextArea('editor', 1, without('files'))).toBe('terminal')
    expect(nextArea('editor', 1, (area) => area === 'editor')).toBe('editor')
  })

  it('knows the area of an element, and that the search in the title bar is the project tabs', () => {
    const inside = (testid: string | null) => ({
      closest: () => (testid === null ? null : { getAttribute: () => testid }),
    })
    expect(areaOf(inside('area-terminal') as unknown as Element)).toBe('terminal')
    expect(areaOf(inside('area-project-tabs') as unknown as Element)).toBe('project-tabs')
    expect(areaOf(inside('area-title-bar') as unknown as Element)).toBe('project-tabs')
    expect(areaOf(inside('area-nothing') as unknown as Element)).toBeNull()
    expect(areaOf(inside(null) as unknown as Element)).toBeNull()
    expect(areaOf(null)).toBeNull()
  })
})

describe('the screen reader mode of the terminals', () => {
  const folders: string[] = []
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  it('follows the system until the menu chooses, and then the menu stands', () => {
    expect(screenReaderMode(null, true)).toBe(true)
    expect(screenReaderMode(null, false)).toBe(false)
    expect(screenReaderMode(false, true)).toBe(false)
    expect(screenReaderMode(true, false)).toBe(true)
  })

  it('follows the system again once the menu says what the system says', () => {
    expect(screenReaderChoiceFor(true, false)).toBe(true)
    expect(screenReaderChoiceFor(false, true)).toBe(false)
    expect(screenReaderChoiceFor(false, false)).toBeNull()
    expect(screenReaderChoiceFor(true, true)).toBeNull()
  })

  it('keeps the choice of the menu between runs, and reads nothing from a bad file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'endurance-screen-reader-'))
    folders.push(folder)
    const file = join(folder, 'screen-reader.json')
    expect(readScreenReaderChoice(file)).toBeNull()
    saveScreenReaderChoice(file, true)
    expect(readScreenReaderChoice(file)).toBe(true)
    saveScreenReaderChoice(file, false)
    expect(readScreenReaderChoice(file)).toBe(false)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ screenReader: false })
    for (const content of ['{"screenReader":"yes"}', 'null', '[]', 'not json']) {
      writeFileSync(file, content)
      expect(readScreenReaderChoice(file), content).toBeNull()
    }
  })

  it('has a menu item that shows the mode and switches it', () => {
    const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
      template.flatMap((item) =>
        Array.isArray(item.submenu) ? [item, ...items(item.submenu)] : [item],
      )
    const choose = vi.fn()
    const build = (on: boolean) =>
      items(
        applicationMenuTemplate(
          () => {},
          () => {},
          { current: 'system', choose: () => {} },
          undefined,
          'darwin',
          undefined,
          undefined,
          { on, choose },
        ),
      ).find((item) => item.id === 'screen-reader')

    expect(build(false)).toMatchObject({
      label: 'Screenreader-Modus im Terminal',
      type: 'checkbox',
      checked: false,
    })
    expect(build(true)?.checked).toBe(true)
    ;(build(true)?.click as (item: { checked: boolean }) => void)({ checked: false })
    expect(choose).toHaveBeenCalledWith(false)
  })
})

/** The contrast ratio of two colors, WCAG 2.x: 1 for the same color, 21 for black on white. */
function contrast(foreground: string, background: string): number {
  const luminance = (hex: string): number => {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5]
      .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [lighter = 0, darker = 0] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('the colors of the terminal (WCAG 1.4.3)', () => {
  const ansi = [
    'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta',
    'brightCyan', 'brightWhite',
  ] as const satisfies readonly (keyof ITheme)[]

  const colorsOf = (theme: ITheme, except: readonly string[] = []): [string, string, string][] => {
    const { background = '' } = theme
    return [...ansi, 'foreground' as const]
      .filter((name) => !except.includes(name))
      .map((name) => [name, theme[name] ?? '', background])
  }

  it('reach 4.5:1 on the light ground, each of the 16 and the text', () => {
    for (const [name, color, background] of colorsOf(lightTerminalTheme)) {
      expect(contrast(color, background), `${name} ${color}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  // `black` is how programs draw what should hardly show, and a cell background (dimmed text,
  // the bars of a progress display): readable as text, it would be no background any more.
  it('reach 4.5:1 on the dark ground, black excepted', () => {
    for (const [name, color, background] of colorsOf(darkTerminalTheme, ['black'])) {
      expect(contrast(color, background), `${name} ${color}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
