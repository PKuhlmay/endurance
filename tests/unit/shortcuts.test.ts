import { EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import type { MenuItemConstructorOptions } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import { setMainLocale } from '../../src/main/i18n'
import { codeFeatures } from '../../src/renderer/src/editor/lsp/features'
import { packageScripts } from '../../src/renderer/src/editor/package-scripts'
import { gitBlame } from '../../src/renderer/src/editor/git-blame'
import { keyEventInit } from '../../src/renderer/src/menu-commands'
import { navigationKey, type NavigationKey } from '../../src/renderer/src/navigation-keys'
import { keysLabel, shortcutAria, shortcutKeys } from '../../src/renderer/src/platform'
import { de } from '../../src/shared/i18n/de'
import { en } from '../../src/shared/i18n/en'
import { isMenuCommand, type MenuCommand } from '../../src/shared/menu'
import {
  acceleratorOf,
  allShortcuts,
  ariaKeyShortcuts,
  keysOn,
  type Keys,
  type ListedShortcut,
} from '../../src/shared/shortcuts'

type Item = MenuItemConstructorOptions

const platforms = ['darwin', 'linux', 'win32'] as const

const flat = (template: Item[]): Item[] =>
  template.flatMap((item) => (Array.isArray(item.submenu) ? [item, ...flat(item.submenu)] : [item]))

const none = { current: 'system' as const, choose: () => {} }

function build(platform: NodeJS.Platform, command: (command: MenuCommand) => void = () => {}): Item[] {
  return applicationMenuTemplate(
    () => {},
    () => {},
    none,
    undefined,
    platform,
    undefined,
    undefined,
    undefined,
    true,
    command,
  )
}

/** The id that the menu item of a function has: the old ids of the main process's own items stay. */
const itemId = (shortcut: ListedShortcut): string =>
  ({ closeTab: 'close-file-tab', closeWindow: 'close-window', reload: 'reload', forceReload: 'force-reload' })[
    shortcut.id as 'closeTab'
  ] ?? `shortcut-${shortcut.id}`

const withMenu = allShortcuts.filter((shortcut) => shortcut.menu !== undefined)

afterEach(() => setMainLocale('de'))

describe('the list of keys', () => {
  it('names every function once, with a text in both languages', () => {
    const ids = allShortcuts.map((shortcut) => shortcut.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(de, id).toHaveProperty(`keyboard.shortcut.${id}`)
      expect(en, id).toHaveProperty(`keyboard.shortcut.${id}`)
    }
  })

  // Two functions on the same keys are fine where they are in different places; only the key of
  // the whole window and the same key in the editor share on purpose: ⇧F6 is the previous area,
  // and the rename in the editor, which takes it first.
  it('has no key twice in the same place, and shares the window only where it says so', () => {
    const sharedOnPurpose = new Set(['previousArea+rename'])
    for (const platform of platforms) {
      const seen = new Map<string, ListedShortcut>()
      for (const shortcut of allShortcuts) {
        if (shortcut.keys.length === 0) continue
        const label = keysLabel(keysOn(shortcut, platform), platform)
        const before = seen.get(label)
        if (before) {
          expect(before.scope, `${before.id} and ${shortcut.id} on ${label}`).not.toBe(shortcut.scope)
          expect(sharedOnPurpose.has(`${before.id}+${shortcut.id}`), `${before.id} and ${shortcut.id}`).toBe(
            before.scope === 'window' || shortcut.scope === 'window',
          )
        }
        seen.set(label, shortcut)
      }
    }
  })

  it('writes the keys the way each platform does', () => {
    expect(shortcutKeys('search', 'darwin')).toBe('⇧⌘F')
    expect(shortcutKeys('search', 'win32')).toBe('Strg+Umschalt+F')
    expect(shortcutKeys('trashFile', 'darwin')).toBe('⌘⌫')
    expect(shortcutKeys('trashFile', 'linux')).toBe('Strg+Rückschritt')
    expect(shortcutKeys('nextProject', 'darwin')).toBe('⌃Bild ↓')
    expect(shortcutKeys('nextProject', 'linux')).toBe('Strg+Bild ↓')
    expect(shortcutKeys('leaveEditor', 'darwin')).toBe('Esc, dann Tab')
    // The keys that differ by platform.
    expect(shortcutKeys('tabFocusMode', 'darwin')).toBe('⌥⇧M')
    expect(shortcutKeys('tabFocusMode', 'win32')).toBe('Strg+M')
  })

  it('gives aria-keyshortcuts the main key of the platform, never a hard-wired one', () => {
    expect(shortcutAria('search', 'darwin')).toBe('Meta+Shift+F')
    expect(shortcutAria('search', 'win32')).toBe('Control+Shift+F')
    expect(shortcutAria('quickOpen', 'linux')).toBe('Control+P')
    expect(shortcutAria('nextProject', 'darwin')).toBe('Control+PageDown')
    expect(ariaKeyShortcuts([{ key: 'Escape' }, { key: 'Tab' }], 'darwin')).toBeUndefined()
  })
})

describe('the application menu and the list', () => {
  it('has every function of the list with its accelerator, on every platform', () => {
    for (const platform of platforms) {
      const items = flat(build(platform))
      for (const shortcut of withMenu) {
        const item = items.find((each) => each.id === itemId(shortcut))
        expect(item, `${shortcut.id} on ${platform}`).toBeDefined()
        expect(item?.label).toBe(de[`keyboard.shortcut.${shortcut.id}` as keyof typeof de])
        expect(item?.accelerator, `${shortcut.id} on ${platform}`).toBe(
          acceleratorOf(keysOn(shortcut, platform)) ?? undefined,
        )
      }
    }
  })

  it('has no accelerator that the list does not name', () => {
    for (const platform of platforms) {
      const named = new Set(withMenu.map((shortcut) => acceleratorOf(keysOn(shortcut, platform))))
      for (const item of flat(build(platform))) {
        if (item.accelerator === undefined) continue
        expect(named.has(item.accelerator as string), `${String(item.label)} on ${platform}`).toBe(true)
      }
    }
  })

  // On a Mac an accelerator is taken before the page sees the key. The page has these keys with
  // the context of the focus (a terminal, the editor), so the menu only shows them.
  it('only shows the accelerators that the page handles, and registers those of the main process', () => {
    const items = flat(build('darwin'))
    for (const shortcut of withMenu) {
      const item = items.find((each) => each.id === itemId(shortcut))
      expect(item?.registerAccelerator, shortcut.id).toBe(shortcut.main ? undefined : false)
    }
  })

  it('asks the page to do a function when its item is chosen, naming the function', () => {
    const command = vi.fn()
    const items = flat(build('linux', command))
    for (const shortcut of withMenu.filter((each) => each.main !== true)) {
      ;(items.find((each) => each.id === itemId(shortcut))?.click as () => void)()
    }
    expect(command.mock.calls.map(([id]) => id)).toEqual(
      withMenu.filter((each) => each.main !== true).map((each) => each.id),
    )
    for (const [id] of command.mock.calls) expect(isMenuCommand(id)).toBe(true)
  })

  it('has "Hilfe" with the keyboard overview on every platform', () => {
    for (const platform of platforms) {
      const command = vi.fn()
      const overview = flat(build(platform, command)).find((item) => item.id === 'keyboard-overview')
      expect(overview?.label).toBe('Tastaturübersicht')
      ;(overview?.click as () => void)()
      expect(command).toHaveBeenCalledWith('keyboardOverview')
    }
  })

  // Electron words an item with a role in the language of the system, unless it has a label.
  it('words every item with a role itself, in the language of the app', () => {
    for (const platform of platforms) {
      for (const item of flat(build(platform))) {
        if (item.role === undefined) continue
        expect(item.label, `${item.role} on ${platform}`).toBeTruthy()
      }
    }
    const english = (): string[] => flat(build('darwin')).map((item) => String(item.label))
    setMainLocale('en')
    expect(english()).toEqual(expect.arrayContaining(['Undo', 'Copy', 'Full Screen', 'Quit Endurance', 'Save']))
    expect(english()).not.toContain('Kopieren')
    setMainLocale('de')
    expect(english()).toEqual(expect.arrayContaining(['Widerrufen', 'Kopieren', 'Vollbild', 'Endurance beenden']))
  })

  it('calls the app "Endurance", not "Endurance IDE"', () => {
    const labels = flat(build('darwin')).map((item) => String(item.label))
    expect(labels).toEqual(expect.arrayContaining(['Über Endurance', 'Endurance ausblenden', 'Endurance beenden']))
    expect(labels.filter((label) => label.includes('IDE'))).toEqual([])
  })
})

describe('the page', () => {
  it('reads the keys that the menu sends as the key handlers of the window do', () => {
    const navigation: Record<string, NavigationKey> = {
      nextArea: 'next-area',
      previousArea: 'previous-area',
      nextFileTab: 'next-file-tab',
      previousFileTab: 'previous-file-tab',
      nextProject: 'next-project',
      previousProject: 'previous-project',
      openHtmlPath: 'open-html-path',
    }
    for (const platform of platforms) {
      for (const [id, expected] of Object.entries(navigation)) {
        const shortcut = allShortcuts.find((each) => each.id === id)
        const [keys] = shortcut ? keysOn(shortcut, platform) : []
        const init = keys ? keyEventInit(keys, platform) : {}
        expect(
          navigationKey({
            key: init.key ?? '',
            ctrlKey: init.ctrlKey ?? false,
            altKey: init.altKey ?? false,
            metaKey: init.metaKey ?? false,
            shiftKey: init.shiftKey ?? false,
          }),
          `${id} on ${platform}`,
        ).toBe(expected)
      }
    }
  })

  it('presses ⌘ on a Mac and Strg elsewhere, and a capital letter with Umschalt', () => {
    const save: Keys = { mod: true, key: 'S' }
    expect(keyEventInit(save, 'darwin')).toMatchObject({ key: 's', metaKey: true, ctrlKey: false, keyCode: 83 })
    expect(keyEventInit(save, 'win32')).toMatchObject({ key: 's', metaKey: false, ctrlKey: true })
    expect(keyEventInit({ mod: true, shift: true, key: 'F' }, 'linux')).toMatchObject({ key: 'F', shiftKey: true })
    // The Control key stays the Control key on a Mac.
    expect(keyEventInit({ ctrl: true, key: 'Tab' }, 'darwin')).toMatchObject({ ctrlKey: true, metaKey: false, keyCode: 9 })
    expect(keyEventInit({ key: 'F6' }, 'darwin')).toMatchObject({ key: 'F6', keyCode: 117 })
  })
})

/** CodeMirror's `Mod-Shift-F10` as the set of its parts, so that the order and the case do not matter. */
const partsOf = (key: string): string => {
  const parts = key.split('-')
  const last = (parts.pop() ?? '').toLowerCase()
  return [...parts.map((part) => part.toLowerCase()).sort(), last].join('+')
}

describe('the keys of the editor', () => {
  const state = EditorState.create({
    extensions: [
      codeFeatures({
        goToDefinition: () => {},
        goBack: () => {},
        findUsages: () => {},
        rename: () => {},
      }).flatMap(
        (extension) => extension.editorExtension ?? [],
      ),
      packageScripts,
      gitBlame,
    ],
  })
  const bound = new Set(
    state
      .facet(keymap)
      .flat()
      .map((binding) => partsOf(binding.key ?? '')),
  )

  // Alt+← is the cursor's move by syntax in the default keys of a PC (IDE-196).
  it('binds "Zurück" to Alt+← on Windows and Linux, as the list says', () => {
    const back = state
      .facet(keymap)
      .flat()
      .find((binding) => partsOf(binding.key ?? '') === partsOf('Mod-Alt-ArrowLeft'))
    expect(back?.win).toBe('Alt-ArrowLeft')
    expect(back?.linux).toBe('Alt-ArrowLeft')
    expect(shortcutKeys('goBack', 'linux')).toBe('Alt+←')
    expect(shortcutKeys('goBack', 'darwin')).toBe('⌥⌘←')
  })

  it('binds every function of the list that is in the editor, to the keys of the list', () => {
    for (const shortcut of allShortcuts.filter((each) => each.scope === 'editor' && each.menu !== undefined)) {
      const [keys] = shortcut.keys
      if (!keys) continue
      const name = [keys.mod ? 'Mod' : '', keys.ctrl ? 'Ctrl' : '', keys.alt ? 'Alt' : '', keys.shift ? 'Shift' : '', keys.key]
        .filter(Boolean)
        .join('-')
      expect(bound.has(partsOf(name)), `${shortcut.id}: ${name}`).toBe(true)
    }
  })
})

describe('the page "Tastatur und Barrierefreiheit"', () => {
  it('names every function of the list with its keys on both kinds of platform', () => {
    const page = readFileSync(join(__dirname, '../../docs/tastatur-und-barrierefreiheit.md'), 'utf8')
    for (const shortcut of allShortcuts) {
      const label = de[`keyboard.shortcut.${shortcut.id}` as keyof typeof de]
      const row = page.split('\n').find((line) => line.startsWith(`| ${label} |`))
      expect(row, shortcut.id).toBeDefined()
      if (shortcut.howto !== undefined) {
        expect(row, shortcut.id).toContain(de[shortcut.howto])
        continue
      }
      expect(row, `${shortcut.id} on a Mac`).toContain(shortcutKeys(shortcut.id, 'darwin'))
      expect(row, `${shortcut.id} on Windows and Linux`).toContain(shortcutKeys(shortcut.id, 'linux'))
    }
  })

  it('is linked from the README', () => {
    expect(readFileSync(join(__dirname, '../../README.md'), 'utf8')).toContain('docs/tastatur-und-barrierefreiheit.md')
  })
})
