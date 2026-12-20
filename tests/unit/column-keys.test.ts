import { describe, expect, it } from 'vitest'
import { columnKey } from '../../src/renderer/src/column-keys'
import { shortcutById } from '../../src/shared/shortcuts'

const press = (key: string, modifiers: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey', boolean>>) => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
})

describe('the keys that fold a column (IDE-175)', () => {
  it('fold the left column with ⇧⌘E on a Mac and Strg+Umschalt+E elsewhere', () => {
    expect(columnKey(press('E', { metaKey: true, shiftKey: true }), 'darwin')).toBe('left')
    expect(columnKey(press('E', { ctrlKey: true, shiftKey: true }), 'win32')).toBe('left')
    expect(columnKey(press('e', { ctrlKey: true, shiftKey: true }), 'linux')).toBe('left')
  })

  it('fold the right column with ⇧⌘J on a Mac and Strg+Umschalt+J elsewhere', () => {
    expect(columnKey(press('J', { metaKey: true, shiftKey: true }), 'darwin')).toBe('right')
    expect(columnKey(press('J', { ctrlKey: true, shiftKey: true }), 'win32')).toBe('right')
  })

  it('leave the keys of the other platform, other modifiers and other letters alone', () => {
    // Strg is not the main key of a Mac, and ⌘ is not that of Windows.
    expect(columnKey(press('E', { ctrlKey: true, shiftKey: true }), 'darwin')).toBeNull()
    expect(columnKey(press('E', { metaKey: true, shiftKey: true }), 'win32')).toBeNull()
    expect(columnKey(press('E', { metaKey: true }), 'darwin')).toBeNull()
    expect(columnKey(press('E', { metaKey: true, shiftKey: true, altKey: true }), 'darwin')).toBeNull()
    expect(columnKey(press('E', { metaKey: true, shiftKey: true, ctrlKey: true }), 'darwin')).toBeNull()
    expect(columnKey(press('K', { metaKey: true, shiftKey: true }), 'darwin')).toBeNull()
  })

  // ⌥ writes characters on a German keyboard, and Ctrl+Alt is AltGr on Windows: [ ] { } | \ @ ~
  it('use neither ⌥ nor Alt, and a letter that is the same on every layout', () => {
    for (const id of ['toggleLeftColumn', 'toggleRightColumn'] as const) {
      const [keys] = shortcutById(id).keys
      expect(keys?.alt, id).toBeUndefined()
      expect(keys?.key, id).toMatch(/^[A-Z]$/)
    }
  })
})
