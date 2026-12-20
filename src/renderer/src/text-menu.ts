import type { TextMenuRequest } from '../../shared/menu'

/**
 * The menu key and ⇧F10 in a text field (IDE-196). With the mouse, the main process hears of the
 * click itself (`main/window/text-menu.ts`); a key press has no place, so the page works out
 * where the caret is. The page asks for it on every platform: a Mac has no menu key, and where the
 * key opens Chromium's own menu, it is stopped here, so that only one menu opens.
 */

type KeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>

export function isTextMenuKey({ key, ctrlKey, altKey, metaKey, shiftKey }: KeyEvent): boolean {
  if (ctrlKey || altKey || metaKey) return false
  return key === 'ContextMenu' ? !shiftKey : key === 'F10' && shiftKey
}

/** The kinds of `<input>` that hold text the user can select. */
const textInputs: ReadonlySet<string> = new Set(['text', 'search', 'url', 'tel', 'email', 'password'])

interface Field {
  editable: boolean
  hasSelection: boolean
  rect: DOMRect
}

/** An input or text area: its selection is its own, not the page's. */
function fieldOf(target: HTMLInputElement | HTMLTextAreaElement): Field | null {
  if (target instanceof HTMLInputElement && !textInputs.has(target.type)) return null
  return {
    editable: !target.readOnly && !target.disabled,
    hasSelection: target.selectionStart !== null && target.selectionStart !== target.selectionEnd,
    rect: target.getBoundingClientRect(),
  }
}

/** Where the caret is: the range of the selection, else the cursor that CodeMirror draws, else the box. */
function caretRect(target: Element): DOMRect {
  const selection = window.getSelection()
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined
  const rect = range?.getClientRects()[0]
  if (rect && (rect.width > 0 || rect.height > 0)) return rect
  const cursor = target.closest('.cm-editor')?.querySelector('.cm-cursor')
  return (cursor ?? target).getBoundingClientRect()
}

/**
 * What the menu key asks for where the focus is, or null if there is nothing for a text menu: the
 * focus is not in a text field, nor is there selected text, or it is in a terminal, which has no
 * menu. Then the key does what it does.
 */
export function textMenuRequest(focused: Element | null = document.activeElement): TextMenuRequest | null {
  if (!focused || focused.closest('.xterm')) return null
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
    const field = fieldOf(focused)
    if (!field) return null
    return { x: field.rect.left, y: field.rect.bottom, editable: field.editable, hasSelection: field.hasSelection }
  }
  const selection = window.getSelection()
  const hasSelection = selection !== null && !selection.isCollapsed
  const editable = focused instanceof HTMLElement && focused.isContentEditable
  if (!editable && !hasSelection) return null
  const rect = caretRect(focused)
  return { x: rect.left, y: rect.bottom, editable, hasSelection }
}
