/**
 * The policy the page runs under (IDE-136). It comes as a response header, so that it holds before
 * the page's first line and can say `frame-ancestors`; a meta tag cannot.
 *
 * Nothing is left to `default-src`: every kind of load is named, and the page may fetch nothing
 * (`connect-src 'none'`), play nothing, start no worker and embed nothing. Its scripts, fonts and
 * pictures come from the app's own scheme; pictures of the project arrive as `data:` URLs.
 *
 * Styles may be inline: CodeMirror and xterm write style elements. A style cannot run script,
 * and what it could load is held back by `img-src` and `font-src`. Trusted Types are not
 * required: Vue, CodeMirror and xterm write HTML through sinks that would each need a policy, and
 * a policy that passes every string protects nothing. Scripts are what the policy guards, and
 * `script-src 'self'` leaves no inline script and no `eval`.
 *
 * With the dev server (`pnpm dev`), the page is on `http://localhost:<port>` and Vite's client
 * talks to that server over a WebSocket, so `connect-src` names it.
 */
export function contentSecurityPolicy(devServer?: string): string {
  const connect = devServer ? ["'self'", `ws://${new URL(devServer).host}`] : ["'none'"]
  const directives: [string, string[]][] = [
    ['default-src', ["'none'"]],
    ['script-src', ["'self'"]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:']],
    ['font-src', ["'self'"]],
    ['connect-src', connect],
    ['media-src', ["'none'"]],
    ['worker-src', ["'none'"]],
    ['manifest-src', ["'none'"]],
    ['object-src', ["'none'"]],
    ['frame-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'none'"]],
    ['form-action', ["'none'"]],
  ]
  return directives.map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ')
}
