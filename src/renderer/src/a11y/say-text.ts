import { onMounted, watch, type Ref } from 'vue'
import { announce, type Urgency } from './announcer'

/**
 * Says a text to a screen reader whenever it appears or changes, for a line of a view that is
 * not worth a notice of its own (a status line, "reading the list …"). The line itself carries
 * no `role`: an element that is inserted together with its text is often not read out
 * (IDE-172), and the announcer's regions are there from the start. A text that does not change
 * is not said again, and none is said while the line cannot be seen, as for a project behind
 * the one in front.
 *
 * @param text what to say; `null`, `undefined` and `''` say nothing
 * @param element the element that shows it, to find out whether it can be seen
 */
export function useSaidText(
  text: () => string | null | undefined,
  urgency: Urgency = 'polite',
  element?: Readonly<Ref<HTMLElement | null>>,
): void {
  function say(): void {
    const value = text()
    if (!value) return
    const shown = element?.value
    if (shown && typeof shown.checkVisibility === 'function' && !shown.checkVisibility()) return
    announce(value, urgency)
  }
  // After the render, so that the element is there to be asked.
  onMounted(say)
  watch(text, say, { flush: 'post' })
}
