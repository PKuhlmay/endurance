import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crashWindowMs, maxCrashReloads, reloadAfterCrash } from '../../src/main/window/crash'
import { isSamePage, pageUrl } from '../../src/main/window/page-url'
import { hardenWebContents, secureWebPreferences } from '../../src/main/window/security'
import { isHiddenTestRun, unseenWindow } from '../../src/main/window/test-run'
import { onWindows } from './mac-only'

// A file on Windows has a drive.
const file = onWindows ? 'C:\\Users\\someone\\My Apps\\Prüf [1]\\index.html' : '/Users/someone/My Apps/Prüf [1]/index.html'
const fileUrl = `file:///${onWindows ? 'C:/' : ''}Users/someone/My%20Apps/Pr%C3%BCf%20%5B1%5D/index.html`
const devUrl = 'http://localhost:5173'

describe('page URL', () => {
  it('is the built file without a dev server', () => {
    expect(pageUrl(file, undefined, false)).toBe(fileUrl)
  })

  it('is the dev server only while the app is not packaged', () => {
    expect(pageUrl(file, devUrl, false)).toBe(devUrl)
    expect(pageUrl(file, devUrl, true), 'a packaged app ignores the variable').toBe(fileUrl)
  })

  it('matches the same file however it is percent-encoded', () => {
    expect(isSamePage(fileUrl.replace('%5B1%5D', '[1]'), fileUrl)).toBe(true)
    expect(isSamePage(`${fileUrl}#section`, fileUrl)).toBe(true)
    expect(isSamePage(fileUrl.replace('index.html', 'other.html'), fileUrl)).toBe(false)
  })

  it('matches the dev server page but no other origin or path', () => {
    expect(isSamePage('http://localhost:5173/', devUrl)).toBe(true)
    expect(isSamePage('http://localhost:5174/', devUrl)).toBe(false)
    expect(isSamePage('http://localhost:5173/other', devUrl)).toBe(false)
    expect(isSamePage('https://example.com/', devUrl)).toBe(false)
    expect(isSamePage('not a url', devUrl)).toBe(false)
  })
})

describe('window security', () => {
  it('isolates and sandboxes the page', () => {
    expect(secureWebPreferences('/preload.js')).toEqual({
      preload: '/preload.js',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
    })
  })

  function harden(mayNavigate: (url: string) => boolean) {
    const listeners = new Map<string, (event: { url: string; preventDefault(): void }) => void>()
    let openHandler: (() => { action: string }) | undefined
    hardenWebContents(
      {
        on: (name: string, listener: (event: { url: string; preventDefault(): void }) => void) => {
          listeners.set(name, listener)
        },
        setWindowOpenHandler: (handler: () => { action: string }) => {
          openHandler = handler
        },
      } as unknown as WebContents,
      mayNavigate,
    )
    const prevented = (name: string, url = 'https://example.com/'): boolean => {
      const preventDefault = vi.fn()
      listeners.get(name)?.({ url, preventDefault })
      return preventDefault.mock.calls.length > 0
    }
    return { prevented, open: () => openHandler?.() }
  }

  it('denies new windows and embedded web views', () => {
    const { prevented, open } = harden(() => false)

    expect(open()).toEqual({ action: 'deny' })
    expect(prevented('will-attach-webview')).toBe(true)
  })

  it('blocks navigation and redirects unless explicitly allowed', () => {
    const { prevented } = harden((url) => url === devUrl)

    expect(prevented('will-navigate')).toBe(true)
    expect(prevented('will-redirect')).toBe(true)
    expect(prevented('will-navigate', devUrl), 'a dev server reload').toBe(false)
  })
})

describe('hidden test runs', () => {
  const asked = { ENDURANCE_TEST_HIDDEN: '1', ENDURANCE_USER_DATA: '/tmp/data' }
  const unpackaged = { isPackaged: false }

  it('happen only when a test asks for it, with a data folder of its own', () => {
    expect(isHiddenTestRun(unpackaged, asked)).toBe(true)
    expect(isHiddenTestRun(unpackaged, {}), 'a normal launch').toBe(false)
    expect(
      isHiddenTestRun(unpackaged, { ENDURANCE_TEST_HIDDEN: '1' }),
      'a stray variable must not hide the app with the real data',
    ).toBe(false)
    expect(isHiddenTestRun(unpackaged, { ENDURANCE_USER_DATA: '/tmp/data' })).toBe(false)
    expect(isHiddenTestRun(unpackaged, { ...asked, ENDURANCE_TEST_HIDDEN: '0' })).toBe(false)
    expect(isHiddenTestRun({ isPackaged: true }, asked), 'never in a packaged app').toBe(false)
  })

  it('never show the window, which keeps rendering and its secure settings', () => {
    const options = { width: 1280, webPreferences: secureWebPreferences('/preload.js') }

    expect(unseenWindow(options)).toEqual({
      width: 1280,
      show: false,
      webPreferences: { ...secureWebPreferences('/preload.js'), backgroundThrottling: false },
    })
  })

  // Under Linux the tests run on a virtual screen, where a hidden window draws at a crawl.
  it('show the window where the screen it is on is a virtual one', () => {
    expect(unseenWindow({}, 'linux').show).toBe(true)
    expect(unseenWindow({}, 'darwin').show).toBe(false)
  })
})

describe('a page whose render process has crashed (IDE-148)', () => {
  function crashing(clock: { now: number } = { now: 0 }) {
    const listeners = new Map<string, (event: unknown, details: { reason: string }) => void>()
    const webContents = {
      on: (name: string, listener: (event: unknown, details: { reason: string }) => void) => {
        listeners.set(name, listener)
      },
      reload: vi.fn(),
      isDestroyed: () => false,
    }
    reloadAfterCrash(webContents as unknown as Parameters<typeof reloadAfterCrash>[0], () => clock.now)
    const crash = (reason = 'crashed'): void => listeners.get('render-process-gone')?.({}, { reason })
    return { crash, webContents, clock }
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))

  it('is loaded again', () => {
    const { crash, webContents } = crashing()

    crash('oom')

    expect(webContents.reload).toHaveBeenCalledOnce()
  })

  it('is left alone when the process ended on its own', () => {
    const { crash, webContents } = crashing()

    crash('clean-exit')

    expect(webContents.reload).not.toHaveBeenCalled()
  })

  it('is not loaded again and again when it crashes at once every time', () => {
    const { crash, webContents, clock } = crashing()

    for (const at of [0, 1000, 2000, 3000, 4000]) {
      clock.now = at
      crash()
    }

    expect(webContents.reload).toHaveBeenCalledTimes(maxCrashReloads)
  })

  it('is loaded again once it has run for a while since the last crashes', () => {
    const { crash, webContents, clock } = crashing()
    for (const at of [0, 1000, 2000, 3000]) {
      clock.now = at
      crash()
    }

    clock.now = 3000 + crashWindowMs
    crash()

    expect(webContents.reload).toHaveBeenCalledTimes(maxCrashReloads + 1)
  })
})
