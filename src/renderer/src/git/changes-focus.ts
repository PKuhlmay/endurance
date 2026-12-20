import { keepFocus } from '../a11y/focus'

/**
 * After an action that can take away the button it was started with (a commit, the end of a
 * merge): the focus goes to the list of changes, else to the box over it, else to the pane
 * itself, and not to the page (IDE-171). Call it when git is through and the status is read
 * again: only then is the button gone. `inside` is any element of the pane, taken before that.
 */
export function keepFocusInChanges(inside: HTMLElement | null): void {
  const pane = inside?.closest<HTMLElement>('[data-testid="changes-pane"]') ?? null
  const find = (selector: string): HTMLElement | null | undefined =>
    pane?.querySelector<HTMLElement>(selector)
  keepFocus(() => find('[role="tree"] [tabindex="0"]') ?? find('.header input') ?? pane)
}
