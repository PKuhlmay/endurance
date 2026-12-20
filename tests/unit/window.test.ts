import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crashWindowMs, maxCrashReloads, reloadAfterCrash } from '../../src/main/window/crash'
import { isSamePage, pageUrl } from '../../src/main/window/page-url'
import {
  hardenWebContents,
  mayUsePermission,
  restrictPermissions,
  secureWebPreferences,
} from '../../src/main/window/security'
import { isHiddenTestRun, unseenWindow } from '../../src/main/window/test-run'

const appUrl = 'endurance://app/index.html'
const devUrl = 'http://localhost:5173'

describe('page URL', () => {
  it('is the page of the app scheme without a dev server', () => {
    expect(pageUrl(undefined, false)).toBe(appUrl)
  })

  it('is the dev server only while the app is not packaged', () => {
    expect(pageUrl(devUrl, false)).toBe(devUrl)
    expect(pageUrl(devUrl, true), 'a packaged app ignores the variable').toBe(appUrl)
  })

  it('matches the page without query and hash, and nothing else of the scheme', () => {
    expect(isSamePage(`${appUrl}#section`, appUrl)).toBe(true)
    expect(isSamePage(`${appUrl}?x=1`, appUrl)).toBe(true)
    expect(isSamePage('endurance://APP/index.html', appUrl)).toBe(true)
    expect(isSamePage('endurance://app/other.html', appUrl)).toBe(false)
    expect(isSamePage('endurance://other/index.html', appUrl), 'another host').toBe(false)
    expect(isSamePage('endurance://app:81/index.html', appUrl), 'a port').toBe(false)
    expect(isSamePage('endurance://someone@app/index.html', appUrl), 'a user name').toBe(false)
    expect(isSamePage('https://app/index.html', appUrl), 'another scheme').toBe(false)
  })

  it('takes no file: page for ours, and never throws for one', () => {
    expect(() => isSamePage('file://host/share/index.html', appUrl)).not.toThrow()
    expect(isSamePage('file://host/share/index.html', appUrl)).toBe(false)
    expect(isSamePage('file:///index.html', appUrl)).toBe(false)
    expect(() => isSamePage(appUrl, 'file://host/share/index.html')).not.toThrow()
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

  // `will-navigate` is only for the main frame; a frame inside the page has this event (IDE-136).
  it('blocks the navigation of any frame, not only of the main one', () => {
    const { prevented } = harden((url) => url === devUrl)

    expect(prevented('will-frame-navigate')).toBe(true)
    expect(prevented('will-frame-navigate', devUrl)).toBe(false)
  })
})

describe('permissions of the page (IDE-142)', () => {
  it('grants only what the page needs, and only to the page itself', () => {
    expect(mayUsePermission('clipboard-sanitized-write', appUrl, appUrl)).toBe(true)
    expect(mayUsePermission('clipboard-sanitized-write', 'https://example.com/', appUrl)).toBe(false)
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'midi', 'hid', 'usb', 'serial', 'fullscreen', 'openExternal', 'unknown']) {
      expect(mayUsePermission(permission, appUrl, appUrl), permission).toBe(false)
    }
  })

  it('answers every request and every check of the session through that rule', () => {
    let request: ((contents: unknown, permission: string, callback: (granted: boolean) => void, details: { requestingUrl: string }) => void) | undefined
    let check: ((contents: unknown, permission: string, origin: string, details: { requestingUrl?: string }) => boolean) | undefined
    restrictPermissions(
      {
        setPermissionRequestHandler: (handler: typeof request) => {
          request = handler
        },
        setPermissionCheckHandler: (handler: typeof check) => {
          check = handler
        },
      } as unknown as Parameters<typeof restrictPermissions>[0],
      appUrl,
    )
    const answer = (permission: string, url: string): boolean | undefined => {
      let granted: boolean | undefined
      request?.(null, permission, (value) => (granted = value), { requestingUrl: url })
      return granted
    }

    expect(answer('media', appUrl)).toBe(false)
    expect(answer('clipboard-sanitized-write', appUrl)).toBe(true)
    expect(answer('clipboard-sanitized-write', 'https://example.com/')).toBe(false)
    expect(check?.(null, 'geolocation', 'endurance://app', { requestingUrl: appUrl })).toBe(false)
    expect(check?.(null, 'clipboard-sanitized-write', 'endurance://app', { requestingUrl: appUrl })).toBe(true)
    expect(check?.(null, 'clipboard-sanitized-write', 'endurance://app', {})).toBe(false)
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
