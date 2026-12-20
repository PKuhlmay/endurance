import { onBeforeUnmount } from 'vue'

interface Point {
  x: number
  y: number
}

/** Why a press ended: let go, Escape, or lost (pointer cancelled, window blurred). */
export type DragEnd = 'drop' | 'escape' | 'cancel'

interface PointerDragOptions<P extends Point> {
  /** How far the pointer has to move before a press counts as a drag and not as a click. */
  threshold: number
  /** The first move past the threshold. `false` gives the press up; `true` goes on. */
  start?: (event: PointerEvent, press: P) => boolean
  /** Every move of a drag that has started, the first one included. */
  move: (event: PointerEvent, press: P) => void
  /** The press is over, whatever ended it. `dragged` says whether a drag had started. */
  end: (reason: DragEnd, dragged: boolean) => void
  /** Also end when the window is blurred or the pointer capture is lost. */
  endOnLostPointer?: boolean
}

/**
 * A press that turns into a drag once the pointer has moved far enough (a project tab, a filter of
 * the Jira window): the listeners on the window, the capture of the pointer, and Escape.
 */
export function usePointerDrag<P extends Point>(options: PointerDragOptions<P>) {
  let press: P | null = null
  let pointerId = -1
  let started = false

  function stop(): void {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onLost)
    window.removeEventListener('lostpointercapture', onLost)
    window.removeEventListener('blur', onLost)
    window.removeEventListener('keydown', onKey, true)
    press = null
  }

  /** Ends the press for `reason`. Whatever comes after the first call is ignored. */
  function finish(reason: DragEnd): void {
    if (press === null) return
    const dragged = started
    started = false
    stop()
    options.end(reason, dragged)
  }

  function onMove(event: PointerEvent): void {
    if (press === null) return
    // The button was let go where the page did not see it: whichever pointer says so.
    if (options.endOnLostPointer && event.buttons === 0) {
      finish('cancel')
      return
    }
    if (event.pointerId !== pointerId) return
    if (!started) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < options.threshold) return
      if (options.start?.(event, press) === false) {
        finish('cancel')
        return
      }
      started = true
    }
    options.move(event, press)
  }

  function onUp(event: PointerEvent): void {
    if (event.pointerId === pointerId) finish('drop')
  }

  function onLost(event: Event): void {
    // A blur and a lost capture are for the window; a cancelled pointer is for this one only.
    if (event.type === 'pointercancel' && (event as PointerEvent).pointerId !== pointerId) return
    if (event.type !== 'pointercancel' && !options.endOnLostPointer) return
    finish('cancel')
  }

  /** Only a drag that runs is cancelled; before that, Escape is for whoever asked. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !started) return
    event.preventDefault()
    event.stopPropagation()
    finish('escape')
  }

  function begin(event: PointerEvent, next: P): void {
    stop()
    press = next
    pointerId = event.pointerId
    started = false
    // The element keeps the pointer, so that a release outside of the app window still ends the drag.
    if (event.currentTarget instanceof HTMLElement) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Without capture, the listeners on the window still see the pointer.
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onLost)
    if (options.endOnLostPointer) {
      // A release that the page never sees, for example after a switch to another app.
      window.addEventListener('lostpointercapture', onLost)
      window.addEventListener('blur', onLost)
    }
    window.addEventListener('keydown', onKey, true)
  }

  /** Ends a press that is running, as if the pointer were lost. */
  const cancel = (): void => finish('cancel')

  onBeforeUnmount(stop)

  return { begin, cancel }
}
