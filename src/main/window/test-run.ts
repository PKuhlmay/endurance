import type { App, BrowserWindowConstructorOptions } from 'electron'
import type { Platform } from '../platform'

/*
 * End-to-end tests start the app again and again while somebody works at this Mac, so such a
 * run must not show anything: no window, no Dock icon, no focus taken away.
 */

/**
 * Only the test harness asks for this. It takes a data folder of its own as well, so that a
 * variable that ends up in a shell profile cannot make the real app invisible, and a packaged
 * app never listens to it.
 */
export const isHiddenTestRun = (app: Pick<App, 'isPackaged'>, env: NodeJS.ProcessEnv): boolean =>
  !app.isPackaged && env.ENDURANCE_TEST_HIDDEN === '1' && !!env.ENDURANCE_USER_DATA

/**
 * A window that is never shown on a Mac. Without background throttling, the page goes on rendering
 * and counts as visible, so layout, timers and animation frames behave as in a shown window.
 * Elsewhere the tests run on a virtual screen (`xvfb-run`) that nobody looks at, and there the
 * window is shown: a hidden one draws at a crawl, which made dragging take half a minute.
 */
export const unseenWindow = (
  options: BrowserWindowConstructorOptions,
  platform: Platform = 'darwin',
): BrowserWindowConstructorOptions => ({
  ...options,
  show: platform !== 'darwin',
  webPreferences: { ...options.webPreferences, backgroundThrottling: false },
})
