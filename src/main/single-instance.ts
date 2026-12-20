import type { App, BrowserWindow } from 'electron'

/** Brings a window that may be minimized or behind others to the front. */
export function bringToFront(
  window: Pick<BrowserWindow, 'isDestroyed' | 'isMinimized' | 'restore' | 'show' | 'focus'> | null,
): void {
  if (window === null || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/**
 * One instance per data folder (IDE-142): two of them would write `state.json`,
 * `recent-projects.json` and `jira.json` against each other. Electron keeps the lock in the data
 * folder, so an instance with a folder of its own (`pnpm dev:own`, every E2E test) runs beside
 * the installed app. A second start on the same folder ends at once and `front` runs in the
 * first. Returns false for such a second start. Has to run after the data folder is set.
 */
export function claimDataFolder(
  app: Pick<App, 'requestSingleInstanceLock' | 'exit' | 'on'>,
  front: () => void,
): boolean {
  if (!app.requestSingleInstanceLock()) {
    // For `pnpm dev` beside the installed app, which would end without a word.
    console.error('Endurance already runs with this data folder. `pnpm dev:own` uses one of its own.')
    app.exit(0)
    return false
  }
  app.on('second-instance', front)
  return true
}
