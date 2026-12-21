/** The system setting "reduce motion" (IDE-164). Styles read it as a media query of their own. */
export const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

/** CodeMirror's own rate, in milliseconds per blink. */
const defaultBlinkRate = 1200

/**
 * How fast the cursor of the editor blinks (IDE-176): 0 switches it off, which CodeMirror does by
 * drawing it steady. A style cannot do this, because the animation runs from a script's setting.
 */
export function cursorBlinkRate(reduced: boolean): number {
  return reduced ? 0 : defaultBlinkRate
}

/** The setting as it holds now; false where there is no `matchMedia`, as in a unit test. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(reducedMotionQuery).matches
  )
}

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
