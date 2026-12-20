import { nextDiagnostic, previousDiagnostic } from '@codemirror/lint'
import { activateHover, closeHoverTooltips, hasHoverTooltips, type Command, type EditorView } from '@codemirror/view'
import { announce } from '../../a11y/announcer'
import { t } from '../../i18n'

/**
 * The info that appears when the mouse rests on a name (IDE-170): the type and documentation of
 * the language server and the text of a problem. Only the mouse showed it. `activateHover` asks
 * every hover source at the cursor, as the mouse would, and the tooltip stays until the text
 * changes, the cursor moves, or Escape closes it (WCAG 1.4.13). A screen reader does not see a
 * tooltip next to the focus, so its text is said as well.
 */

/** How long a language server may take to answer, in tries of `pollMs`. */
const maxTries = 30
const pollMs = 100
/** A page of documentation is not read out in one piece. */
const maxSpoken = 600

function say(view: EditorView, tries: number): void {
  const text = [...view.dom.querySelectorAll('.cm-tooltip')]
    .map((tooltip) => (tooltip.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((part) => part !== '')
    .join(' ')
  if (text !== '') {
    announce(text.length > maxSpoken ? `${text.slice(0, maxSpoken)}…` : text)
    return
  }
  if (tries >= maxTries) announce(t('keyboard.cursorInfo.none'))
  else setTimeout(() => say(view, tries + 1), pollMs)
}

/** Shows the type, the documentation and the problem at the cursor. */
export function showInfoAtCursor(view: EditorView): boolean {
  activateHover(view, view.state.selection.main.head, 1, {
    until: (transaction) => transaction.docChanged || transaction.selection !== undefined,
  })
  say(view, 0)
  return true
}

/** Goes to the next problem; the tooltip with its text opens, and is said as well. */
export const nextProblem: Command = (view) => {
  const moved = nextDiagnostic(view)
  if (moved) say(view, 0)
  return moved
}

export const previousProblem: Command = (view) => {
  const moved = previousDiagnostic(view)
  if (moved) say(view, 0)
  return moved
}

/** Escape closes a tooltip, whether the mouse or the keyboard opened it. */
export function closeInfo(view: EditorView): boolean {
  if (!hasHoverTooltips(view.state)) return false
  view.dispatch({ effects: closeHoverTooltips })
  return true
}
