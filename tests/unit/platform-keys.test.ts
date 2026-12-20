import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import { setMainLocale } from '../../src/main/i18n'
import { clipboardKey, wordJump } from '../../src/renderer/src/terminal/keys'

const none = { key: '', altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }

describe('jumping a word in the terminal', () => {
  it('is ⌥ with an arrow on a Mac, and Strg with an arrow elsewhere', () => {
    expect(wordJump({ ...none, key: 'ArrowLeft', altKey: true }, 'darwin')).toBe('\x1bb')
    expect(wordJump({ ...none, key: 'ArrowRight', ctrlKey: true }, 'darwin')).toBeNull()
    expect(wordJump({ ...none, key: 'ArrowLeft', ctrlKey: true }, 'linux')).toBe('\x1bb')
    expect(wordJump({ ...none, key: 'ArrowRight', ctrlKey: true }, 'win32')).toBe('\x1bf')
    expect(wordJump({ ...none, key: 'ArrowLeft', altKey: true }, 'linux')).toBeNull()
  })

  it('leaves a chord with Umschalt or another modifier to the terminal', () => {
    expect(wordJump({ ...none, key: 'ArrowLeft', ctrlKey: true, shiftKey: true }, 'linux')).toBeNull()
    expect(wordJump({ ...none, key: 'ArrowLeft', ctrlKey: true, altKey: true }, 'linux')).toBeNull()
  })
})

describe('copying and pasting in the terminal', () => {
  it('is Strg+Umschalt+C and Strg+Umschalt+V where Strg+C interrupts', () => {
    const chord = { ...none, ctrlKey: true, shiftKey: true }
    expect(clipboardKey({ ...chord, key: 'C' }, 'linux')).toBe('copy')
    expect(clipboardKey({ ...chord, key: 'v' }, 'win32')).toBe('paste')
  })

  it('is also Strg+V on Windows, where its own terminal pastes with that', () => {
    const strg = { ...none, ctrlKey: true, key: 'v' }
    expect(clipboardKey(strg, 'win32')).toBe('paste')
    // A shell on Linux reads Strg+V as "take the next key as it is".
    expect(clipboardKey(strg, 'linux')).toBeNull()
    expect(clipboardKey(strg, 'darwin')).toBeNull()
    // AltGr arrives as Strg+Alt, and Alt+V is how claude pastes an image on Windows.
    expect(clipboardKey({ ...strg, altKey: true }, 'win32')).toBeNull()
    expect(clipboardKey({ ...none, altKey: true, key: 'v' }, 'win32')).toBeNull()
  })

  it('leaves Strg+C alone, and everything on a Mac', () => {
    expect(clipboardKey({ ...none, key: 'c', ctrlKey: true }, 'linux')).toBeNull()
    expect(clipboardKey({ ...none, key: 'C', ctrlKey: true, shiftKey: true }, 'darwin')).toBeNull()
    expect(clipboardKey({ ...none, key: 'C', ctrlKey: true, shiftKey: true, altKey: true }, 'linux')).toBeNull()
  })
})

describe('the application menu without a Mac', () => {
  const build = (platform: NodeJS.Platform) =>
    applicationMenuTemplate(() => {}, () => {}, { current: 'system', choose: () => {} }, undefined, platform)

  // IDE-188: the Mac keeps all the standard items of its application menu, and has the two for
  // updates in it; elsewhere they are in "Hilfe".
  const entries = (item: MenuItemConstructorOptions | undefined): string[] =>
    ((item?.submenu ?? []) as MenuItemConstructorOptions[]).map((entry) => entry.role ?? entry.id ?? entry.type ?? '')

  it('has the application menu only on a Mac', () => {
    expect(entries(build('darwin')[0])).toEqual([
      'about',
      'check-for-updates',
      'auto-update',
      'separator',
      'services',
      'separator',
      'hide',
      'hideOthers',
      'unhide',
      'separator',
      'quit',
    ])
    expect(build('linux').some((item) => item.role === 'appMenu')).toBe(false)
    expect(build('linux').some((item) => item.label === 'Endurance')).toBe(false)
  })

  it('has "Hilfe" with the keyboard overview, and with the two update items where there is no application menu', () => {
    const help = build('win32').find((item) => item.label === 'Hilfe')
    expect(entries(help)).toEqual(['keyboard-overview', 'separator', 'check-for-updates', 'auto-update'])
    // A Mac has the updates in its application menu, and "Hilfe" with the overview only.
    expect(entries(build('darwin').find((item) => item.label === 'Hilfe'))).toEqual(['keyboard-overview'])
  })

  // The standard window menu of Linux and Windows has "Close" on Strg+W, which belongs to the tab.
  it('brings no second Strg+W: the standard window menu is only on a Mac', () => {
    expect(build('darwin').some((item) => item.role === 'windowMenu')).toBe(true)
    expect(build('linux').some((item) => item.role === 'windowMenu')).toBe(false)
    const window = build('linux').find((item) => item.label === 'Fenster')
    const submenu = (window?.submenu ?? []) as { role?: string; accelerator?: string }[]
    expect(submenu.filter((item) => item.role !== undefined).map((item) => item.role)).toEqual(['minimize', 'zoom'])
    // The one function of the list in it has F2, not Strg+W.
    expect(submenu.map((item) => item.accelerator).filter(Boolean)).toEqual(['F2'])
  })

  it('ends the file menu with the way to quit, where there is no application menu', () => {
    const file = (platform: NodeJS.Platform) =>
      build(platform).find((item) => item.label === (platform === 'darwin' ? 'Ablage' : 'Datei'))
    const entries = (platform: NodeJS.Platform) => (file(platform)?.submenu as { role?: string }[]).map((item) => item.role)
    expect(entries('linux')).toContain('quit')
    expect(entries('win32')).toContain('quit')
    expect(entries('darwin')).not.toContain('quit')
  })

  // "Ablage" is what a Mac calls it; Windows and Linux know it as "Datei" (IDE-196).
  it('calls the file menu "Ablage" on a Mac and "Datei" elsewhere, in either language', () => {
    const titles = (platform: NodeJS.Platform) => build(platform).map((item) => item.label)
    expect(titles('darwin')).toContain('Ablage')
    expect(titles('darwin')).not.toContain('Datei')
    for (const platform of ['linux', 'win32'] as const) {
      expect(titles(platform), platform).toContain('Datei')
      expect(titles(platform), platform).not.toContain('Ablage')
    }
    setMainLocale('en')
    expect(titles('linux')).toContain('File')
    setMainLocale('de')
  })
})
