// The context menu and the delete keys of the file tree (IDE-176, IDE-198).
import { describe, expect, it } from 'vitest'
import { isTrashKey, treeMenuItems } from '../../src/renderer/src/components/files/tree-menu'

const options = { manager: 'Finder', canIgnore: true }
const file = { kind: 'file', name: 'a.ts', expanded: false } as const
const folder = { kind: 'folder', name: 'src', expanded: false } as const

/** The labels, with a line "—" where a separator is. */
const outline = (items: ReturnType<typeof treeMenuItems>): string[] =>
  items.flatMap((item) => (item.separatorBefore ? ['—', item.label] : [item.label]))

describe('the menu of a row', () => {
  it('opens a file first, then groups what is new, where it is, what changes it and the Trash', () => {
    expect(outline(treeMenuItems(file, options))).toEqual([
      'Öffnen',
      '—',
      'Neue Datei',
      'Neuer Ordner',
      '—',
      'Im Finder zeigen',
      'Pfad kopieren',
      'Absoluten Pfad kopieren',
      '—',
      'Umbenennen',
      'Zu .gitignore hinzufügen',
      '—',
      'In den Papierkorb legen',
    ])
  })

  it('opens up a folder, or closes it', () => {
    expect(treeMenuItems(folder, options)[0]).toMatchObject({ action: 'toggle', label: 'Aufklappen' })
    expect(treeMenuItems({ ...folder, expanded: true }, options)[0]).toMatchObject({
      action: 'toggle',
      label: 'Zuklappen',
    })
  })

  it('has nothing to open, rename or delete for the project folder, and no line above its first entry', () => {
    const items = treeMenuItems(null, options)

    expect(items.map((item) => item.action)).toEqual([
      'new-file',
      'new-folder',
      'reveal',
      'copy-absolute-path',
    ])
    expect(items[0]?.separatorBefore).toBe(false)
  })
})

describe('the keys that move to the Trash', () => {
  const press = (key: string, modifiers: { metaKey?: boolean; ctrlKey?: boolean } = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    ...modifiers,
  })

  it('are Delete, and Backspace with the main key', () => {
    expect(isTrashKey(press('Delete'), 'darwin')).toBe(true)
    expect(isTrashKey(press('Backspace', { metaKey: true }), 'darwin')).toBe(true)
    expect(isTrashKey(press('Backspace', { ctrlKey: true }), 'linux')).toBe(true)
  })

  it('are not the bare Backspace, nor the wrong modifier', () => {
    expect(isTrashKey(press('Backspace'), 'darwin')).toBe(false)
    expect(isTrashKey(press('Backspace', { ctrlKey: true }), 'darwin')).toBe(false)
    expect(isTrashKey(press('Backspace', { metaKey: true }), 'linux')).toBe(false)
  })
})
