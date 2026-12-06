import type { BrowserWindow, Rectangle } from 'electron'
import { defaultWindowSize, minimumWindowSize } from '../window/size'
import type { SavedWindow } from './file'
import type { SessionStore } from './session'

export interface WindowPlacement {
  x?: number
  y?: number
  width: number
  height: number
}

/** The strip at the top of the window that it can be dragged by (--titlebar-height). */
const gripHeight = 44
/** How much of that strip has to be on a display for the user to get hold of the window. */
const reach = { width: 100, height: 20 }

const shared = (start: number, length: number, otherStart: number, otherLength: number): number =>
  Math.max(0, Math.min(start + length, otherStart + otherLength) - Math.max(start, otherStart))

/** The display on which most of the title bar can be reached, if any. */
function displayOf(window: SavedWindow, workAreas: readonly Rectangle[]): Rectangle | undefined {
  let best: Rectangle | undefined
  let most = 0
  for (const area of workAreas) {
    const width = shared(window.x, window.width, area.x, area.width)
    const height = shared(window.y, gripHeight, area.y, area.height)
    if (width < reach.width || height < reach.height || width * height <= most) continue
    best = area
    most = width * height
  }
  return best
}

const fit = (size: number, min: number, max: number): number =>
  Math.round(Math.max(min, Math.min(size, max)))

/**
 * Where the window opens. The saved place only counts if the window can be reached there on
 * one of the displays there are now; otherwise it is centered. It is never larger than its
 * display. `workAreas` are the usable parts of the displays, the primary one first.
 */
export function windowPlacement(
  saved: SavedWindow | null,
  workAreas: readonly Rectangle[],
): WindowPlacement {
  if (saved === null) return { ...defaultWindowSize }
  const found = displayOf(saved, workAreas)
  const area = found ?? workAreas[0]
  const size = {
    width: fit(saved.width, minimumWindowSize.width, area?.width ?? saved.width),
    height: fit(saved.height, minimumWindowSize.height, area?.height ?? saved.height),
  }
  return found ? { x: Math.round(saved.x), y: Math.round(saved.y), ...size } : size
}

/**
 * Brings back full screen or the maximized window. Never for a window that must not be seen:
 * both calls show it.
 */
export function restoreWindowMode(
  window: Pick<BrowserWindow, 'maximize' | 'setFullScreen'>,
  saved: SavedWindow | null,
  unseen: boolean,
): void {
  if (saved === null || unseen) return
  if (saved.fullScreen) window.setFullScreen(true)
  else if (saved.maximized) window.maximize()
}

export type FollowedWindow = Pick<
  BrowserWindow,
  'on' | 'getNormalBounds' | 'isMaximized' | 'isFullScreen' | 'isDestroyed'
>

/** Keeps the session up to date about the window, and has it written when the window closes. */
export function followWindow(
  window: FollowedWindow,
  session: Pick<SessionStore, 'setWindow' | 'flush'>,
): void {
  function take(): void {
    if (window.isDestroyed()) return
    session.setWindow({
      ...window.getNormalBounds(),
      maximized: window.isMaximized(),
      fullScreen: window.isFullScreen(),
    })
  }
  window.on('resize', take)
  window.on('move', take)
  window.on('maximize', take)
  window.on('unmaximize', take)
  window.on('enter-full-screen', take)
  window.on('leave-full-screen', take)
  window.on('close', () => {
    take()
    session.flush()
  })
  take()
}
