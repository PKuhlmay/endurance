import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * The one page the window may show: the Vite dev server during `pnpm dev`, otherwise the built
 * file. A packaged app ignores the variable, so the environment cannot point it elsewhere.
 */
export function pageUrl(
  rendererFile: string,
  devServerUrl: string | undefined,
  isPackaged: boolean,
): string {
  return !isPackaged && devServerUrl ? devServerUrl : pathToFileURL(rendererFile).href
}

/** Compares without query and hash. */
export function isSamePage(url: string, page: string): boolean {
  if (!URL.canParse(url)) return false
  const actual = new URL(url)
  const expected = new URL(page)
  if (actual.protocol !== expected.protocol || actual.host !== expected.host) return false
  // Chromium and Node percent-encode file paths differently, so compare the decoded paths.
  if (expected.protocol === 'file:') return fileURLToPath(actual) === fileURLToPath(expected)
  return actual.pathname === expected.pathname
}
