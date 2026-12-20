import { protocol, type Session } from 'electron'
import { appScheme, serveAppFile } from './app-protocol'
import { contentSecurityPolicy } from './content-security-policy'

/**
 * Has to run before the app is ready. `standard` and `secure` make it a page origin of its own
 * (storage, `'self'` in the policy); `codeCache` lets V8 keep the compiled script, which a
 * `file:` page got without asking.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: appScheme, privileges: { standard: true, secure: true, codeCache: true } },
  ])
}

/** Serves the built page from `root` on the app's scheme (IDE-136). */
export function serveApp(session: Session, root: string): void {
  session.protocol.handle(appScheme, (request) => serveAppFile(root, request))
}

/**
 * The dev server sends no policy of its own, so it gets the one of the app with the server named
 * for hot reload. Only for `pnpm dev`; the built page gets its policy from `serveAppFile`.
 */
export function applyPolicyToDevServer(session: Session, devServerUrl: string): void {
  const policy = contentSecurityPolicy(devServerUrl)
  session.webRequest.onHeadersReceived({ urls: [`${new URL(devServerUrl).origin}/*`] }, (details, done) => {
    done({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] } })
  })
}
