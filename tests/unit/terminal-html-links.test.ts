import { describe, expect, it, vi } from 'vitest'
import {
  createHtmlLinkProvider,
  findHtmlPaths,
  htmlLinksOnLine,
  lastHtmlPath,
  openLastHtmlPath,
  registerHtmlLinkSource,
  type LinkBuffer,
} from '../../src/renderer/src/terminal/html-links'

const pathsIn = (text: string): string[] => findHtmlPaths(text).map((match) => match.path)

describe('finding paths to HTML files in text', () => {
  it('finds an absolute path ending in .html or .htm, in any case', () => {
    expect(pathsIn('Open /Users/x/Dev/Other/re-local/index.html now')).toEqual([
      '/Users/x/Dev/Other/re-local/index.html',
    ])
    expect(pathsIn('/tmp/old/PAGE.HTM')).toEqual(['/tmp/old/PAGE.HTM'])
    expect(pathsIn('/index.html')).toEqual(['/index.html'])
  })

  it('reports where the path is in the text', () => {
    const text = 'Wrote /a/b.html.'
    const [match] = findHtmlPaths(text)
    expect(text.slice(match?.start, match?.end)).toBe('/a/b.html')
  })

  it('leaves out punctuation, quotes and brackets around the path', () => {
    expect(pathsIn('Open /a/b.html.')).toEqual(['/a/b.html'])
    expect(pathsIn('Open (/a/b.html)')).toEqual(['/a/b.html'])
    expect(pathsIn('Pages: /a/b.html, /c/d.htm; done')).toEqual(['/a/b.html', '/c/d.htm'])
    expect(pathsIn('"/a/b.html"')).toEqual(['/a/b.html'])
    expect(pathsIn("'/a/b.html'")).toEqual(['/a/b.html'])
    expect(pathsIn('`/a/b.html`')).toEqual(['/a/b.html'])
    expect(pathsIn('[/a/b.html]')).toEqual(['/a/b.html'])
    expect(pathsIn('<file>/a/b.html</file>')).toEqual(['/a/b.html'])
    expect(pathsIn('path=/a/b.html')).toEqual(['/a/b.html'])
    expect(pathsIn('/a/b.html: not found')).toEqual(['/a/b.html'])
    expect(pathsIn('see /a/b.html#top')).toEqual(['/a/b.html'])
  })

  it('keeps umlauts, # and ? inside the name', () => {
    expect(pathsIn('Öffne /Users/x/Ärger/Größe#1?.html bitte')).toEqual([
      '/Users/x/Ärger/Größe#1?.html',
    ])
    expect(pathsIn('/a/foo(1)/b.html')).toEqual(['/a/foo(1)/b.html'])
  })

  it('ignores what is not an absolute path to a page', () => {
    expect(pathsIn('relative/path/page.html')).toEqual([])
    expect(pathsIn('./page.html and ../page.html')).toEqual([])
    expect(pathsIn('~/page.html')).toEqual([])
    expect(pathsIn('https://example.com/page.html')).toEqual([])
    expect(pathsIn('file:///a/page.html')).toEqual([])
    expect(pathsIn('/a/notes.txt /a/page.html.bak /a/page.htmlx /a/page.js')).toEqual([])
    expect(pathsIn('/a/folder.html/file.txt')).toEqual([])
    expect(pathsIn('/a/b.html5')).toEqual([])
    expect(pathsIn('.html')).toEqual([])
    expect(pathsIn('/.html')).toEqual([])
  })

  it('does not take spaces into a path', () => {
    expect(pathsIn('/Users/x/My Files/page.html')).toEqual([])
  })
})

/**
 * A screen of `cols` columns made like xterm.js makes it: a line that does not fit goes on in
 * the next row, which is marked as wrapped. A wide character takes two cells; the second one
 * has width 0.
 */
function screen(cols: number, lines: string[]): LinkBuffer & { length: number } {
  interface Cell {
    chars: string
    width: number
  }
  const rows: { wrapped: boolean; cells: Cell[] }[] = []
  for (const line of lines) {
    let current: Cell[] = []
    let wrapped = false
    const push = (cell: Cell, size: number): void => {
      if (current.length + size > cols) {
        // What does not fit moves on; a wide character leaves its last cell empty.
        while (current.length < cols) current.push({ chars: '', width: 1 })
        rows.push({ wrapped, cells: current })
        current = []
        wrapped = true
      }
      current.push(cell)
      if (size === 2) current.push({ chars: '', width: 0 })
    }
    for (const char of line) {
      const wide = /[一-鿿]/.test(char)
      push({ chars: char, width: wide ? 2 : 1 }, wide ? 2 : 1)
    }
    while (current.length < cols) current.push({ chars: '', width: 1 })
    rows.push({ wrapped, cells: current })
  }
  return {
    length: rows.length,
    getLine: (y) => {
      const row = rows[y]
      if (!row) return undefined
      return {
        isWrapped: row.wrapped,
        length: cols,
        getCell: (x) => {
          const cell = row.cells[x]
          return cell && { getChars: () => cell.chars, getWidth: () => cell.width }
        },
      }
    },
  }
}

describe('links on a line of the terminal', () => {
  it('gives the range of the path, counted from 1 with the end included', () => {
    const buffer = screen(40, ['Open /a/b.html now'])

    expect(htmlLinksOnLine(buffer, 1)).toEqual([
      { path: '/a/b.html', range: { start: { x: 6, y: 1 }, end: { x: 14, y: 1 } } },
    ])
    expect(htmlLinksOnLine(buffer, 2)).toEqual([])
  })

  it('joins a path that the terminal wrapped at the end of the line', () => {
    const buffer = screen(10, ['see /home/someone/page.html ok'])
    // Rows: "see /home/", "someone/pa", "ge.html ok"

    const expected = [
      { path: '/home/someone/page.html', range: { start: { x: 5, y: 1 }, end: { x: 7, y: 3 } } },
    ]
    expect(htmlLinksOnLine(buffer, 1)).toEqual(expected)
    expect(htmlLinksOnLine(buffer, 2)).toEqual(expected)
    expect(htmlLinksOnLine(buffer, 3)).toEqual(expected)
  })

  it('does not join lines that the program ended itself', () => {
    const buffer = screen(10, ['see /home/', 'someone/page.html'])

    expect(htmlLinksOnLine(buffer, 1)).toEqual([])
    expect(htmlLinksOnLine(buffer, 2)).toEqual([])
  })

  it('wraps a path in a line of its own, and a path that fills a row exactly', () => {
    const buffer = screen(12, ['/a/b/c/d.html', 'next'])

    expect(htmlLinksOnLine(buffer, 1).map((link) => link.path)).toEqual(['/a/b/c/d.html'])
    expect(htmlLinksOnLine(buffer, 2).map((link) => link.path)).toEqual(['/a/b/c/d.html'])
    expect(htmlLinksOnLine(buffer, 3)).toEqual([])

    const exact = screen(9, ['/a/b.html', 'x'])
    expect(htmlLinksOnLine(exact, 1)).toEqual([
      { path: '/a/b.html', range: { start: { x: 1, y: 1 }, end: { x: 9, y: 1 } } },
    ])
  })

  it('counts the cells of wide characters', () => {
    const buffer = screen(40, ['中文 /a/b.html'])

    expect(htmlLinksOnLine(buffer, 1)).toEqual([
      { path: '/a/b.html', range: { start: { x: 6, y: 1 }, end: { x: 14, y: 1 } } },
    ])
  })

  it('joins a path across a wide character that did not fit', () => {
    // "/a/中" needs 5 cells; the wide character moves to the next row.
    const buffer = screen(4, ['/a/中b.html'])

    expect(htmlLinksOnLine(buffer, 1).map((link) => link.path)).toEqual(['/a/中b.html'])
  })

  it('finds two paths on one line, and none in other output', () => {
    const buffer = screen(60, ['/a/one.html and /b/two.htm', 'nothing here'])

    expect(htmlLinksOnLine(buffer, 1).map((link) => link.path)).toEqual(['/a/one.html', '/b/two.htm'])
    expect(htmlLinksOnLine(buffer, 2)).toEqual([])
  })
})

describe('the link provider', () => {
  const provide = (
    provider: ReturnType<typeof createHtmlLinkProvider>,
    y: number,
  ): ReturnType<typeof htmlLinksOnLine> | undefined => {
    let result: unknown
    provider.provideLinks(y, (links) => (result = links))
    return result as ReturnType<typeof htmlLinksOnLine> | undefined
  }
  const click = (button = 0): MouseEvent => ({ button }) as MouseEvent

  it('offers the path with its range, and opens it on a click', () => {
    const open = vi.fn<(path: string) => void>()
    const provider = createHtmlLinkProvider(
      { buffer: { active: screen(40, ['Open /a/b.html now']) }, hasSelection: () => false },
      open,
    )

    const links = provide(provider, 1)
    expect(links).toHaveLength(1)
    expect(links?.[0]).toMatchObject({
      text: '/a/b.html',
      range: { start: { x: 6, y: 1 }, end: { x: 14, y: 1 } },
    })
    const link = links?.[0] as unknown as { activate(event: MouseEvent, text: string): void }
    link.activate(click(), '/a/b.html')

    expect(open).toHaveBeenCalledExactlyOnceWith('/a/b.html')
  })

  it('has nothing to offer on a line without a path', () => {
    const provider = createHtmlLinkProvider(
      { buffer: { active: screen(40, ['no path']) }, hasSelection: () => false },
      vi.fn(),
    )

    expect(provide(provider, 1)).toBeUndefined()
  })

  it('does not open anything after a drag that selected text, or a click of another button', () => {
    const open = vi.fn<(path: string) => void>()
    let selected = true
    const provider = createHtmlLinkProvider(
      { buffer: { active: screen(40, ['/a/b.html']) }, hasSelection: () => selected },
      open,
    )
    const link = provide(provider, 1)?.[0] as unknown as {
      activate(event: MouseEvent, text: string): void
    }

    link.activate(click(), '/a/b.html')
    selected = false
    link.activate(click(2), '/a/b.html')

    expect(open).not.toHaveBeenCalled()
  })
})

// IDE-170: the keyboard opens the last path of the output.
describe('the last path to an HTML file in the output', () => {
  it('is the last one on the last line that has one', () => {
    const buffer = screen(60, ['/a/one.html and /b/two.htm', 'later /c/three.html', 'nothing here', ''])

    expect(lastHtmlPath(buffer)).toBe('/c/three.html')
    expect(lastHtmlPath(screen(60, ['/a/one.html and /b/two.htm', 'nothing']))).toBe('/b/two.htm')
  })

  it('joins a path that the terminal wrapped, and counts it once', () => {
    const buffer = screen(10, ['see /home/someone/page.html ok', 'done'])

    expect(lastHtmlPath(buffer)).toBe('/home/someone/page.html')
  })

  it('is null where the output has none', () => {
    expect(lastHtmlPath(screen(40, ['hello', 'world']))).toBeNull()
    expect(lastHtmlPath(screen(40, []))).toBeNull()
  })

  it('opens it from the terminal that has the focus, and says when there is none', () => {
    const element = (focused: boolean) => ({
      contains: () => focused,
      getClientRects: () => [{}],
      closest: () => null,
    })
    const open = vi.fn<(path: string) => void>()
    const make = (lines: string[], focused: boolean) =>
      registerHtmlLinkSource({
        element: () => element(focused) as unknown as HTMLElement,
        buffer: () => screen(40, lines),
        open,
      })
    const stops = [make(['/x/first.html'], false), make(['/y/second.html'], true)]

    expect(openLastHtmlPath({} as Element)).toBe(true)
    expect(open.mock.calls).toEqual([['/y/second.html']])
    stops.forEach((stop) => stop())

    const empty = make(['nothing'], true)
    expect(openLastHtmlPath({} as Element)).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
    empty()
  })

  it('never takes the terminal of a project that is not in front', () => {
    const open = vi.fn<(path: string) => void>()
    const make = (line: string, inFront: boolean) =>
      registerHtmlLinkSource({
        // A view that is not in front keeps its size and is inert (ProjectViews.vue).
        element: () =>
          ({
            contains: () => false,
            getClientRects: () => [{}],
            closest: () => (inFront ? null : {}),
          }) as unknown as HTMLElement,
        buffer: () => screen(40, [line]),
        open,
      })
    const behind = make('/behind/page.html', false)
    expect(openLastHtmlPath({} as Element)).toBe(false)

    const front = make('/front/page.html', true)
    expect(openLastHtmlPath({} as Element)).toBe(true)
    expect(open.mock.calls).toEqual([['/front/page.html']])
    behind()
    front()
  })
})
