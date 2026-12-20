import type { Session, WebContents, WebPreferences } from 'electron'
import { isSamePage } from './page-url'

export function secureWebPreferences(preload: string): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webviewTag: false,
  }
}

/** No new windows, no web views, and no navigation unless `mayNavigate` allows the target. */
export function hardenWebContents(
  contents: WebContents,
  mayNavigate: (url: string) => boolean,
): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
  const guard = (event: { url: string; preventDefault(): void }): void => {
    if (!mayNavigate(event.url)) event.preventDefault()
  }
  // `will-navigate` is only for the main frame; `will-frame-navigate` is for every frame (IDE-136).
  contents.on('will-navigate', guard)
  contents.on('will-frame-navigate', guard)
  contents.on('will-redirect', guard)
}

/**
 * What the page may ask the system for (IDE-142). Electron grants every permission unless told
 * otherwise, so a camera, the location, notifications or reading the clipboard would be given to
 * whatever runs in the page. The terminal copies a selection with `navigator.clipboard.writeText`,
 * which is the one thing it needs. Paste comes as an event of the page and needs no permission.
 */
const allowedPermissions: ReadonlySet<string> = new Set(['clipboard-sanitized-write'])

export function mayUsePermission(permission: string, requestingUrl: string, page: string): boolean {
  return allowedPermissions.has(permission) && isSamePage(requestingUrl, page)
}

export function restrictPermissions(
  session: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>,
  page: string,
): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(mayUsePermission(permission, details.requestingUrl, page))
  })
  session.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    mayUsePermission(permission, details.requestingUrl ?? '', page),
  )
}
