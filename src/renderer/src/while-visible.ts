/**
 * Recurring work that nobody can see the result of must not run in a hidden window: a minimized
 * or hidden page has no one to look at a status bar, and on a laptop the timers are what keeps
 * the battery busy (IDE-181). Two helpers for that: `everyWhileVisible` for the timer, and
 * `refreshOnFocus` for catching up when the window comes back.
 *
 * `visibilitychange` is listened to on the window, where it arrives from the document.
 */

/** Whether the window is minimized or hidden. */
export const isPageHidden = (): boolean => typeof document !== 'undefined' && document.hidden

/**
 * Runs `task` every `intervalMs`, but not while the page is hidden. It does not run when the
 * page is shown again: whoever needs to catch up asks `refreshOnFocus`, which does it once for
 * everybody. Returns the way to stop.
 */
export function everyWhileVisible(task: () => void, intervalMs: number): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = (): void => {
    clearInterval(timer)
    timer = undefined
  }
  const follow = (): void => {
    if (isPageHidden()) stop()
    else timer ??= setInterval(task, intervalMs)
  }
  window.addEventListener('visibilitychange', follow)
  follow()
  return () => {
    window.removeEventListener('visibilitychange', follow)
    stop()
  }
}

/** Two returns of the window within this long are one. Alt-tabbing back and forth is no news. */
export const focusGapMs = 1000
/** A task that does not answer within this long does not hold up the ones after it. */
const taskLimitMs = 5000

type Task = () => unknown

const tasks = new Set<Task>()
let target: Window | null = null
let lastRun = Number.NEGATIVE_INFINITY

/** Runs the tasks one after the other, so that git is not asked four things at once. */
async function run(): Promise<void> {
  // A window that is hidden has nobody to catch up for; the showing does it.
  if (isPageHidden()) return
  const now = Date.now()
  if (now - lastRun < focusGapMs) return
  lastRun = now
  for (const task of [...tasks]) {
    if (!tasks.has(task)) continue
    let limit: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.resolve(task()),
        new Promise((resolve) => (limit = setTimeout(resolve, taskLimitMs))),
      ])
    } catch (cause) {
      console.error(cause)
    } finally {
      clearTimeout(limit)
    }
  }
}

/** The listener for both events: a promise must not come back from it. */
const onReturn = (): void => void run()

function detach(): void {
  target?.removeEventListener('focus', onReturn)
  target?.removeEventListener('visibilitychange', onReturn)
  target = null
}

/**
 * Runs `task` when the window gets the focus or is shown again after it was hidden, in case a
 * change went unnoticed meanwhile. All tasks run together, one after the other, and at most
 * once per `focusGapMs`. Returns the way to stop.
 */
export function refreshOnFocus(task: Task): () => void {
  if (target !== window) {
    // The tasks of another window are of no use to this one.
    detach()
    tasks.clear()
    target = window
    lastRun = Number.NEGATIVE_INFINITY
    target.addEventListener('focus', onReturn)
    target.addEventListener('visibilitychange', onReturn)
  }
  tasks.add(task)
  return () => {
    tasks.delete(task)
    if (tasks.size === 0) detach()
  }
}
