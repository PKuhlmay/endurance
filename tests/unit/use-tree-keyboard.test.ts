// The keys of the two trees (files, changes): one table instead of two copies (IDE-197).
import { describe, expect, it } from 'vitest'
import { treeKey } from '../../src/renderer/src/composables/use-tree-keyboard'

const key = (name: string, extra: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({
  key: name,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
})

describe('treeKey', () => {
  it.each([
    ['ArrowDown', 'next'],
    ['ArrowUp', 'previous'],
    ['Home', 'first'],
    ['End', 'last'],
    ['ArrowRight', 'right'],
    ['ArrowLeft', 'left'],
    ['Enter', 'enter'],
    [' ', 'space'],
    ['F2', 'rename'],
    ['Delete', 'delete'],
    // A bare Backspace deletes nothing (IDE-198); with the main key it does, below.
    ['Backspace', null],
    ['ContextMenu', 'menu'],
  ])('%s is %s', (name, action) => {
    expect(treeKey(key(name), 'darwin')).toBe(action)
  })

  it('takes Shift+F10 for the menu and Shift+F6 for renaming, and Shift+F10 only with Shift', () => {
    expect(treeKey(key('F10', { shiftKey: true }), 'darwin')).toBe('menu')
    expect(treeKey(key('F10'), 'darwin')).toBeNull()
    expect(treeKey(key('F6', { shiftKey: true }), 'darwin')).toBe('rename')
    expect(treeKey(key('F6'), 'darwin')).toBeNull()
  })

  it('leaves everything with the main key to the menu of the app, except delete', () => {
    expect(treeKey(key('ArrowDown', { metaKey: true }), 'darwin')).toBeNull()
    expect(treeKey(key('Backspace', { metaKey: true }), 'darwin')).toBe('delete')
    expect(treeKey(key('ArrowDown', { ctrlKey: true }), 'win32')).toBeNull()
    expect(treeKey(key('Delete', { ctrlKey: true }), 'win32')).toBe('delete')
  })

  it('ignores the other modifier and Alt', () => {
    expect(treeKey(key('ArrowDown', { ctrlKey: true }), 'darwin')).toBeNull()
    expect(treeKey(key('ArrowDown', { metaKey: true }), 'win32')).toBeNull()
    expect(treeKey(key('ArrowDown', { altKey: true }), 'darwin')).toBeNull()
  })

  it('knows no other key', () => {
    expect(treeKey(key('a'), 'darwin')).toBeNull()
  })
})
