/** The system setting "reduce motion" (IDE-164). Styles read it as a media query of their own. */
export const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

/**
 * Calls `apply` with the setting now and each time it changes, for what only a script can switch,
 * like the blinking cursor of the terminal. The result stops it.
 */
export function followReducedMotion(
  apply: (reduced: boolean) => void,
  matchMedia: (query: string) => MediaQueryList = window.matchMedia.bind(window),
): () => void {
  const setting = matchMedia(reducedMotionQuery)
  const onChange = (event: MediaQueryListEvent): void => apply(event.matches)
  setting.addEventListener('change', onChange)
  apply(setting.matches)
  return () => setting.removeEventListener('change', onChange)
}
