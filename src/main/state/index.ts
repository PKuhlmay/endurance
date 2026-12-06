import { app, screen, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { MainContext } from '../domain'
import type { ProjectRegistry } from '../projects/registry'
import { openStateFile, type SavedWindow } from './file'
import { registerStateHandlers } from './ipc'
import { createSessionStore, type SessionStore } from './session'
import { followWindow, restoreWindowMode, windowPlacement, type WindowPlacement } from './window'

/** What is kept across restarts: see `state.json` in docs/architecture.md. */
export const openSession = (dataFolder: string, projects: ProjectRegistry): SessionStore =>
  createSessionStore(openStateFile(join(dataFolder, 'state.json')), projects)

export function registerStateIpc({ ipc }: Pick<MainContext, 'ipc'>, session: SessionStore): void {
  registerStateHandlers(ipc, session)
  // Quitting does not close the projects, so they are all still there.
  app.on('will-quit', () => session.flush())
}

/** The usable parts of the displays, the primary one first. */
function workAreas(): Electron.Rectangle[] {
  const primary = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().filter((display) => display.id !== primary.id)
  return [primary, ...others].map((display) => display.workArea)
}

/**
 * Creates the window where the last run left it, and keeps track of it from then on. Only
 * once the app is ready.
 */
export function openSavedWindow(
  session: SessionStore,
  unseen: boolean,
  create: (placement: WindowPlacement) => BrowserWindow,
): BrowserWindow {
  const saved: SavedWindow | null = session.restoredWindow
  const window = create(windowPlacement(saved, workAreas()))
  restoreWindowMode(window, saved, unseen)
  followWindow(window, session)
  return window
}
