import { describe, expect, it } from 'vitest'
import { mainKey, otherKey, shortcutLabel } from '../../src/renderer/src/platform'

const meta = { metaKey: true, ctrlKey: false }
const ctrl = { metaKey: false, ctrlKey: true }

describe('the main key of a shortcut', () => {
  it('is ⌘ on a Mac and Strg elsewhere', () => {
    expect(mainKey(meta, 'darwin')).toBe(true)
    expect(mainKey(ctrl, 'darwin')).toBe(false)
    expect(mainKey(ctrl, 'linux')).toBe(true)
    expect(mainKey(meta, 'linux')).toBe(false)
    expect(mainKey(ctrl, 'win32')).toBe(true)
  })

  it('leaves the other one as the modifier a shortcut must not have', () => {
    expect(otherKey(ctrl, 'darwin')).toBe(true)
    expect(otherKey(meta, 'darwin')).toBe(false)
    expect(otherKey(meta, 'linux')).toBe(true)
    expect(otherKey(ctrl, 'linux')).toBe(false)
  })
})

describe('a shortcut as it is written', () => {
  it('stays as it is on a Mac', () => {
    expect(shortcutLabel('⇧⌘F', 'darwin')).toBe('⇧⌘F')
    expect(shortcutLabel('⌘⌫', 'darwin')).toBe('⌘⌫')
  })

  it('uses the words of the keys elsewhere, in the order a person says them', () => {
    expect(shortcutLabel('⌘P', 'linux')).toBe('Strg+P')
    expect(shortcutLabel('⇧⌘F', 'linux')).toBe('Strg+Umschalt+F')
    expect(shortcutLabel('⌘⌫', 'win32')).toBe('Strg+Rückschritt')
    expect(shortcutLabel('⌥⌘Z', 'linux')).toBe('Strg+Alt+Z')
  })

  it('writes a click and a plain mention without a plus', () => {
    expect(shortcutLabel('⌘-Klick', 'linux')).toBe('Strg-Klick')
    expect(shortcutLabel('Mehrere auswählen: ⌘-Klick – jedes', 'linux')).toBe(
      'Mehrere auswählen: Strg-Klick – jedes',
    )
    expect(shortcutLabel('Datei suchen (⌘P)', 'linux')).toBe('Datei suchen (Strg+P)')
    expect(shortcutLabel('Nicht gespeichert (⌘S).', 'linux')).toBe('Nicht gespeichert (Strg+S).')
  })
})
