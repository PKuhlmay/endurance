import { BrowserWindow, nativeTheme, type BrowserWindowConstructorOptions } from 'electron'
import { currentPlatform } from '../platform'
import { windowBackground } from './appearance'
import { secureWebPreferences } from './security'
import { minimumWindowSize } from './size'
import { unseenWindow } from './test-run'

export function createMainWindow(
  preload: string,
  page: string,
  unseen: boolean,
  placement: Pick<BrowserWindowConstructorOptions, 'x' | 'y' | 'width' | 'height'>,
): BrowserWindow {
  const options: BrowserWindowConstructorOptions = {
    ...placement,
    minWidth: minimumWindowSize.width,
    minHeight: minimumWindowSize.height,
    title: 'Endurance',
    // On a Mac the page draws the title bar; only the window buttons stay native. Their position
    // fits its height and the room it keeps free (--titlebar-height, --traffic-lights-space).
    // Elsewhere the system's own title bar stays, with its buttons, above the page (IDE-113).
    ...(currentPlatform() === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 12, y: 16 } }
      : {}),
    // What shows before the page has drawn; it changes with the theme (see index.ts).
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    webPreferences: secureWebPreferences(preload),
  }
  const window = new BrowserWindow(unseen ? unseenWindow(options, currentPlatform()) : options)
  void window.loadURL(page)
  return window
}
