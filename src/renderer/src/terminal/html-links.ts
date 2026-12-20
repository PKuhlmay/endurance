import type { ILink, ILinkProvider } from '@xterm/xterm'
import { currentPlatform } from '../platform'

/*
 * Paths to HTML files in terminal output, as links (IDE-95): Claude names the page it has made
 * by its absolute path, often in another repository. Only the text is judged here; the main
 * process decides what opens (`main/terminal/html-link.ts`).
 */

export interface HtmlPathMatch {
  path: string
  /** Index of the first character in the text, and of the one after the last. */
  start: number
  end: number
}

/**
 * An absolute path ending in .html or .htm, without spaces. It starts at the beginning, after a
 * space, a quote, a bracket, `>`, `=`, `,` or `;`: not inside a longer word, so not in a
 * relative path or an address. Not under `/net/`, which the Mac mounts from another host on
 * access (IDE-139). The name may hold any other character (umlauts, `#`, `?`,
 * round brackets); the shortest match wins, so a `.` or `)` after the extension is not part of it.
 * Not followed by anything that would make the extension longer or the page a folder.
 */
const unixHtmlPath =
  /(?<![^\s"'`([<>{=,;])\/(?!net\/)[^\s"'`<>[\]{}|\\]*?[^\s"'`<>[\]{}|\\/]\.html?(?!\.?[\p{L}\p{N}_/-])/giu
/**
 * The same on Windows: from a drive, with either separator (IDE-117). Not from a share or a
 * device (`\\host\share`, `\\?\`): a click would make Windows connect to that host and send the
 * user's hash (IDE-139).
 */
const windowsHtmlPath =
  /(?<![^\s"'`([<>{=,;])[a-z]:[\\/][^\s"'`<>[\]{}|]*?[^\s"'`<>[\]{}|\\/]\.html?(?!\.?[\p{L}\p{N}_/\\-])/giu

/** The paths to HTML files in `text`, a line as the user sees it. */
export function findHtmlPaths(text: string, platform = currentPlatform()): HtmlPathMatch[] {
  // The common case, on every line the mouse crosses.
  if (!/\.htm/i.test(text)) return []
  const pattern = platform === 'win32' ? windowsHtmlPath : unixHtmlPath
  return [...text.matchAll(pattern)].map((match) => ({
    path: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }))
}

interface BufferCell {
  getChars(): string
  getWidth(): number
}

interface BufferLine {
  readonly isWrapped: boolean
  readonly length: number
  getCell(x: number): BufferCell | undefined
}

/** What of xterm.js's buffer is read; the real one fits. */
export interface LinkBuffer {
  getLine(y: number): BufferLine | undefined
}

export interface HtmlLink {
  path: string
  /** In xterm.js positions: counted from 1, the end included. */
  range: ILink['range']
}

/** Where a character of the text is drawn: column and row (from 0), and the cells it takes. */
interface Spot {
  x: number
  y: number
  width: number
}

/**
 * The text of the line at row `y` (from 0) as the user sees it, with rows that the terminal
 * wrapped put together, and where each of its characters is. Lines that the program ended
 * itself stay apart.
 */
function logicalLine(buffer: LinkBuffer, y: number): { text: string; spots: Spot[] } {
  let first = y
  while (buffer.getLine(first)?.isWrapped) first--
  let text = ''
  const spots: Spot[] = []
  for (let row = first; ; row++) {
    const line = buffer.getLine(row)
    if (!line) break
    const wraps = buffer.getLine(row + 1)?.isWrapped === true
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)
      const width = cell?.getWidth() ?? 1
      // The second cell of a wide character is part of the first.
      if (!cell || width === 0) continue
      let chars = cell.getChars()
      if (chars === '') {
        // A wide character that did not fit leaves the last cell of a wrapped row empty.
        if (wraps && x === line.length - 1) continue
        chars = ' '
      }
      for (let unit = 0; unit < chars.length; unit++) spots.push({ x, y: row, width })
      text += chars
    }
    if (!wraps) break
  }
  return { text, spots }
}

/** The paths to HTML files on the line at row `y` (from 1) of the terminal, as links. */
export function htmlLinksOnLine(buffer: LinkBuffer, y: number): HtmlLink[] {
  const { text, spots } = logicalLine(buffer, y - 1)
  const links: HtmlLink[] = []
  for (const { path, start, end } of findHtmlPaths(text)) {
    const first = spots[start]
    const last = spots[end - 1]
    if (!first || !last) continue
    // The range goes over all rows that the path is on; xterm.js draws and finds it there.
    if (y - 1 < first.y || y - 1 > last.y) continue
    links.push({
      path,
      range: {
        start: { x: first.x + 1, y: first.y + 1 },
        end: { x: last.x + last.width, y: last.y + 1 },
      },
    })
  }
  return links
}

/**
 * Links for the paths to HTML files in the output. A click without dragging (no selected text)
 * calls `open`. The links are underlined and get the pointer cursor while the mouse is over
 * them; xterm.js does that by itself.
 */
export function createHtmlLinkProvider(
  terminal: { buffer: { active: LinkBuffer }; hasSelection(): boolean },
  open: (path: string) => void,
): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const links = htmlLinksOnLine(terminal.buffer.active, y)
      callback(
        links.length === 0
          ? undefined
          : links.map(({ path, range }) => ({
              range,
              text: path,
              activate(event) {
                // A drag over the path selects text; only a plain click with the main button opens.
                if (event.button !== 0 || terminal.hasSelection()) return
                open(path)
              },
            })),
      )
    },
  }
}
