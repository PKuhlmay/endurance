import { appPageUrl } from './app-protocol'

/**
 * The one page the window may show: the Vite dev server during `pnpm dev`, otherwise the built
 * page, served by the app's own scheme. A packaged app ignores the variable, so the environment
 * cannot point it elsewhere.
 */
export function pageUrl(devServerUrl: string | undefined, isPackaged: boolean): string {
  return !isPackaged && devServerUrl ? devServerUrl : appPageUrl
}

/**
 * Compares scheme, host and path, without query and hash. Never throws: an address that cannot be
 * read is another page.
 */
export function isSamePage(url: string, page: string): boolean {
  if (!URL.canParse(url) || !URL.canParse(page)) return false
  const actual = new URL(url)
  const expected = new URL(page)
  return (
    actual.protocol === expected.protocol &&
    actual.host.toLowerCase() === expected.host.toLowerCase() &&
    actual.username === '' &&
    actual.password === '' &&
    (actual.pathname || '/') === (expected.pathname || '/')
  )
}
