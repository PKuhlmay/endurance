import { describe, expect, it } from 'vitest'
import {
  folderHints,
  overflowOf,
  type NamedTab,
} from '../../src/renderer/src/components/editor/tab-names'
import { baseName } from '../../src/shared/paths'

const root = '/p/app'
const file = (path: string): NamedTab => ({ id: `file:${path}`, name: baseName(path), path, detail: null })
const hintsOf = (...paths: string[]): (string | undefined)[] => {
  const tabs = paths.map(file)
  const hints = folderHints(tabs, root)
  return tabs.map((tab) => hints.get(tab.id))
}

describe('telling tabs of the same name apart (IDE-196)', () => {
  it('says nothing for tabs that read differently', () => {
    expect(hintsOf('/p/app/src/a.ts', '/p/app/src/b.ts', '/p/app/lib/c.ts')).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('names the folder of each of two files of the same name', () => {
    expect(hintsOf('/p/app/src/a/index.ts', '/p/app/src/b/index.ts')).toEqual(['a', 'b'])
  })

  it('takes more of the path when the last folder is the same, too', () => {
    expect(hintsOf('/p/app/src/x/index.ts', '/p/app/lib/x/index.ts')).toEqual(['src/x', 'lib/x'])
  })

  it('does not name a file in the project folder, whose name is different from the other one', () => {
    expect(hintsOf('/p/app/index.ts', '/p/app/src/index.ts')).toEqual([undefined, 'src'])
  })

  it('treats each name on its own', () => {
    expect(
      hintsOf('/p/app/a/x.ts', '/p/app/b/x.ts', '/p/app/a/y.ts', '/p/app/z/q/y.ts', '/p/app/c.ts'),
    ).toEqual(['a', 'b', 'a', 'q', undefined])
  })

  it('counts a comparison apart from the file it compares, and apart from other comparisons', () => {
    const open = file('/p/app/src/a/index.ts')
    const diff = { ...file('src/a/index.ts'), id: 'diff:1', detail: 'Vergleich' }
    const other = { ...file('src/b/index.ts'), id: 'diff:2', detail: 'Vergleich' }

    const hints = folderHints([open, diff, other], root)

    expect(hints.get(open.id)).toBeUndefined()
    expect(hints.get(diff.id)).toBe('a')
    expect(hints.get(other.id)).toBe('b')
  })

  it('reads paths of a Windows project', () => {
    const hints = folderHints(
      [file('C:\\p\\app\\src\\a\\index.ts'), file('C:\\p\\app\\src\\b\\index.ts')],
      'C:\\p\\app',
    )

    expect([...hints.values()]).toEqual(['a', 'b'])
  })
})

describe('whether the tab bar has more to show', () => {
  const strip = (scrollLeft: number, clientWidth: number, scrollWidth: number) => ({
    scrollLeft,
    clientWidth,
    scrollWidth,
  })

  it('has nothing to say when all the tabs fit', () => {
    expect(overflowOf(strip(0, 600, 600))).toEqual({ before: false, after: false })
    // A pixel of rounding is no overflow.
    expect(overflowOf(strip(0, 600, 601))).toEqual({ before: false, after: false })
  })

  it('has tabs behind the edge it cannot show', () => {
    expect(overflowOf(strip(0, 600, 900))).toEqual({ before: false, after: true })
    expect(overflowOf(strip(120, 600, 900))).toEqual({ before: true, after: true })
    expect(overflowOf(strip(300, 600, 900))).toEqual({ before: true, after: false })
  })
})
