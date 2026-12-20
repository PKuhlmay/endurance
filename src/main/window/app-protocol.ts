import { readFile, realpath } from 'node:fs/promises'
import { extname, isAbsolute, join, relative } from 'node:path'
import { contentSecurityPolicy } from './content-security-policy'

/**
 * The UI is not a `file:` page (IDE-136). A `file:` page may read every file its user can, with
 * `fetch`, `XMLHttpRequest` or an image, whatever the policy says about `'self'`. This scheme has
 * one host and serves nothing but the files below `out/renderer`, so `'self'` means exactly that.
 */
export const appScheme = 'endurance'
const appHost = 'app'
export const appPageUrl = `${appScheme}://${appHost}/index.html`

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
}

/** Spellings that exist to get past a check: encoded dots, slashes and backslashes, NUL. */
const disguised = /%(?:2e|2f|5c|00)|\\|\0/i

/**
 * The file below `root` that an address of the app's scheme means, or null for an address that is
 * not one: another scheme, another host, a port or user name, and any path that is built to leave
 * the folder. Meant for the text of the request as Chromium sends it, which has its dot segments
 * resolved already; the text is checked as it is, because `new URL` would resolve `%2e%2e` away
 * and hide that somebody wrote it.
 */
export function resolveAppFile(root: string, url: string): string | null {
  const match = new RegExp(`^${appScheme}://([^/?#]*)([^?#]*)`, 'i').exec(url)
  if (match === null || match[1]?.toLowerCase() !== appHost) return null
  const path = match[2] || '/'
  if (disguised.test(path)) return null

  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  // A drive letter, or a stream of a file on Windows; no file of the app has a colon.
  if (/[:\\\0]/.test(decoded)) return null

  const segments = decoded.slice(1).split('/')
  const last = segments.length - 1
  // `..` and `.` never get this far from Chromium. An empty segment is only the end of a folder.
  if (segments.some((segment, index) => segment === '..' || segment === '.' || (segment === '' && index !== last))) {
    return null
  }
  const file = segments.join('/') === '' ? join(root, 'index.html') : join(root, ...segments)
  const way = relative(root, file)
  return way === '' || way.startsWith('..') || isAbsolute(way) ? null : file
}

const refuse = (status: number, headers?: Record<string, string>): Response =>
  new Response(null, { status, headers })

/** Answers a request of the app's scheme: a file below `root` for a GET, nothing else. */
export async function serveAppFile(root: string, request: Request): Promise<Response> {
  if (request.method !== 'GET') return refuse(405, { allow: 'GET' })
  const file = resolveAppFile(root, request.url)
  if (file === null) return refuse(403)

  try {
    // A link inside the folder that points out of it does not count as a file of the app. The
    // packaged app is read from `app.asar`, which is sealed by the integrity fuse and holds no
    // links out; Electron's fs answers `realpath` there on its own terms, so it is not asked.
    let real = file
    if (!/\.asar([\\/]|$)/i.test(root)) {
      const [target, realRoot] = await Promise.all([realpath(file), realpath(root)])
      const way = relative(realRoot, target)
      if (way === '' || way.startsWith('..') || isAbsolute(way)) return refuse(403)
      real = target
    }
    const content = await readFile(real)
    return new Response(content, {
      headers: {
        'content-type': contentTypes[extname(real).toLowerCase()] ?? 'application/octet-stream',
        'content-security-policy': contentSecurityPolicy(),
        'x-content-type-options': 'nosniff',
      },
    })
  } catch {
    // Missing, or a folder.
    return refuse(404)
  }
}
