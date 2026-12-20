import type { ShortcutId } from '../../shared/shortcuts'
import type { FontTarget, useFontsStore } from './stores/fonts'

/**
 * The font size from the menu "Darstellung" (IDE-175). One rule for the three items: they act on
 * the terminal, if the focus is in a terminal or a Claude session (both are xterm.js), and on the
 * editor everywhere else, whatever is in front.
 */
export type FontCommand = Extract<ShortcutId, 'fontLarger' | 'fontSmaller' | 'fontReset'>

export const isFontCommand = (id: string): id is FontCommand =>
  id === 'fontLarger' || id === 'fontSmaller' || id === 'fontReset'

/** What an element is in, as far as the font size is concerned. */
export interface FontContext {
  closest(selector: string): unknown
}

export function fontTargetAt(element: FontContext | null): FontTarget {
  return element?.closest('.xterm') ? 'terminal' : 'editor'
}

/** Does the command on the target that the element is in. Returns what changed and the new size. */
export function changeFont(
  command: FontCommand,
  element: FontContext | null,
  fonts: ReturnType<typeof useFontsStore>,
): { target: FontTarget; size: number } {
  const target = fontTargetAt(element)
  const size =
    command === 'fontReset' ? fonts.reset(target) : fonts.change(target, command === 'fontLarger' ? 1 : -1)
  return { target, size }
}
