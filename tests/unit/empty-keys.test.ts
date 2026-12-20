import { describe, expect, it } from 'vitest'
import { emptyEditorKeys, emptyEditorShortcuts } from '../../src/renderer/src/components/editor/empty-keys'
import { shortcutKeys } from '../../src/renderer/src/platform'
import { shortcuts } from '../../src/shared/shortcuts'

describe('the keys that an empty editor names (IDE-196)', () => {
  it('takes text and keys from the list of shortcuts, for the platform', () => {
    expect(emptyEditorKeys('darwin')).toEqual([
      { id: 'quickOpen', label: 'Datei suchen…', keys: '⌘P' },
      { id: 'search', label: 'Im Projekt suchen…', keys: '⇧⌘F' },
      { id: 'nextArea', label: 'Nächster Bereich', keys: 'F6' },
    ])
    expect(emptyEditorKeys('linux').map((each) => each.keys)).toEqual(['Strg+P', 'Strg+Umschalt+F', 'F6'])
  })

  it('names only functions that exist and have a key', () => {
    for (const id of emptyEditorShortcuts) {
      expect(shortcuts.some((each) => each.id === id), id).toBe(true)
      expect(shortcutKeys(id, 'darwin'), id).not.toBe('')
    }
  })
})
