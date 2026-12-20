// @vitest-environment jsdom
// The menu key and ⇧F10 in a text field (IDE-196): page side.
import { afterEach, describe, expect, it } from 'vitest'
import { isTextMenuKey, textMenuRequest } from '../../src/renderer/src/text-menu'

const keys = (key: string, modifiers: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey', true>> = {}) => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
})

// jsdom draws nothing, so it has no boxes for a range: like a caret that has none.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList

afterEach(() => {
  document.body.innerHTML = ''
})

function focus(html: string): Element {
  document.body.innerHTML = html
  const element = document.body.firstElementChild
  if (!(element instanceof HTMLElement)) throw new Error('no element')
  element.focus()
  return element
}

describe('the keys', () => {
  it('are the menu key and ⇧F10, alone', () => {
    expect(isTextMenuKey(keys('ContextMenu'))).toBe(true)
    expect(isTextMenuKey(keys('F10', { shiftKey: true }))).toBe(true)
    for (const other of [
      keys('F10'),
      keys('F10', { shiftKey: true, ctrlKey: true }),
      keys('F10', { shiftKey: true, metaKey: true }),
      keys('ContextMenu', { altKey: true }),
      keys('F9', { shiftKey: true }),
    ]) {
      expect(isTextMenuKey(other), JSON.stringify(other)).toBe(false)
    }
  })
})

describe('what the menu key asks for', () => {
  it('is a menu with cut and paste in a text field, with no selection to cut', () => {
    const field = focus('<input type="text" value="hello">')

    expect(textMenuRequest(field)).toMatchObject({ editable: true, hasSelection: false })
  })

  it('knows the selection of a field, which is its own and not the page’s', () => {
    const field = focus('<textarea>hello world</textarea>') as HTMLTextAreaElement
    field.setSelectionRange(0, 5)

    expect(textMenuRequest(field)).toMatchObject({ editable: true, hasSelection: true })
  })

  it('offers only to copy from a field that cannot be changed', () => {
    const field = focus('<input type="text" value="hello" readonly>') as HTMLInputElement
    field.setSelectionRange(0, 2)

    expect(textMenuRequest(field)).toMatchObject({ editable: false, hasSelection: true })
    expect(textMenuRequest(focus('<input type="text" disabled>'))).toMatchObject({ editable: false })
  })

  it('is a menu for the editor, which is not an input but a field that can be edited', () => {
    const field = focus('<div contenteditable="true" tabindex="0">text</div>')
    Object.defineProperty(field, 'isContentEditable', { value: true })

    expect(textMenuRequest(field)).toMatchObject({ editable: true })
  })

  it('is nothing for a button, a checkbox, or the terminal: the key does what it did', () => {
    expect(textMenuRequest(focus('<button>Save</button>'))).toBeNull()
    expect(textMenuRequest(focus('<input type="checkbox">'))).toBeNull()
    expect(textMenuRequest(null)).toBeNull()
    document.body.innerHTML = '<div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div>'
    expect(textMenuRequest(document.querySelector('textarea'))).toBeNull()
  })

  it('puts the menu under the field when the caret cannot be told', () => {
    const field = focus('<input type="text">')

    expect(textMenuRequest(field)).toMatchObject({ x: expect.any(Number), y: expect.any(Number) })
  })
})
