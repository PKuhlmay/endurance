import type { WebContents } from 'electron'

/** A page that crashes this often within `crashWindowMs` is not loaded again. */
export const maxCrashReloads = 3
export const crashWindowMs = 30_000

/**
 * Loads the page again when its render process is gone, so that the window does not stay empty
 * (IDE-148). The main process still holds the projects and the saved state, so the new page
 * opens where the old one was. A page that crashes at once every time gives up after a few
 * tries instead of reloading for ever.
 */
export function reloadAfterCrash(
  webContents: Pick<WebContents, 'on' | 'reload' | 'isDestroyed'>,
  now: () => number = Date.now,
): void {
  let crashes: number[] = []
  webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || webContents.isDestroyed()) return
    const time = now()
    crashes = crashes.filter((at) => time - at < crashWindowMs)
    if (crashes.length >= maxCrashReloads) {
      console.error(`The page crashed again (${details.reason}); it is not loaded again.`)
      return
    }
    crashes.push(time)
    webContents.reload()
  })
}
