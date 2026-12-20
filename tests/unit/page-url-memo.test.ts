// IDE-187: `isSamePage` runs for every event that goes to the page, also for each chunk of a
// terminal. The address of the page does not change between two of them, so parsing it again is
// work for nothing; the answer must stay exactly what the parsing gives.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSamePage } from '../../src/main/window/page-url'

const page = 'endurance-app://app/index.html'

afterEach(() => vi.restoreAllMocks())

describe('isSamePage', () => {
  it('parses the same two addresses once, however often it is asked', () => {
    const parse = vi.spyOn(URL, 'canParse')
    for (let time = 0; time < 1000; time++) expect(isSamePage(page, page)).toBe(true)
    // One read of each address at most, not one per call.
    expect(parse.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('still tells another page from this one, also when asked about it in between', () => {
    expect(isSamePage(page, page)).toBe(true)
    expect(isSamePage('endurance-app://evil/index.html', page)).toBe(false)
    expect(isSamePage(page, page)).toBe(true)
    expect(isSamePage('endurance-app://user:secret@app/index.html', page)).toBe(false)
    expect(isSamePage('not an address', page)).toBe(false)
    expect(isSamePage(`${page}?query#hash`, page)).toBe(true)
  })

  it('does not take the answer for one page as the answer for another', () => {
    expect(isSamePage('http://localhost:5173/', 'http://localhost:5173/')).toBe(true)
    expect(isSamePage('http://localhost:5173/', page)).toBe(false)
  })

  it('does not keep every address it was ever asked about', () => {
    for (let index = 0; index < 500; index++) isSamePage(`endurance-app://app/${index}`, page)
    const parse = vi.spyOn(URL, 'canParse')
    // An old one is parsed again; the answer is the same.
    expect(isSamePage('endurance-app://app/0', page)).toBe(false)
    expect(parse).toHaveBeenCalled()
  })
})
