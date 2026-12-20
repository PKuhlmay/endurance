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
 * The answers for the latest addresses. Every event that goes to the page asks, a terminal does
 * so for each chunk, and the page's address stays the same. The answer depends on the two strings
 * alone. Few, and thrown away when full: the address of a frame is not ours to trust, so the
 * list must not grow with what it is shown.
 */
const answers = new Map<string, boolean>()
const answersLimit = 16

/**
 * Compares scheme, host and path, without query and hash. Never throws: an address that cannot be
 * read is another page.
 */
export function isSamePage(url: string, page: string): boolean {
  const key = `${page}\n${url}`
  const known = answers.get(key)
  if (known !== undefined) return known
  const answer = compare(url, page)
  if (answers.size >= answersLimit) answers.clear()
  answers.set(key, answer)
  return answer
}

function compare(url: string, page: string): boolean {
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
