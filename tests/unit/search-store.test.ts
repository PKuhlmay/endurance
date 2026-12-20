import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { searchDelayMs, useSearchStore, type SearchState } from '../../src/renderer/src/stores/search'
import type { Project } from '../../src/shared/projects'
import type { ContentResult, FileHits, FileListResult, SearchApi } from '../../src/shared/search'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

type Bridge = { [K in keyof SearchApi]: Mock<SearchApi[K]> }
let bridge: Bridge
/** The calls that wait for an answer, in the order made. */
let searches: { projectId: string; query: string; answer: (result: ContentResult) => void }[]
let listings: { projectId: string; answer: (result: FileListResult) => void }[]

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  searches = []
  listings = []
  bridge = {
    searchContent: vi.fn<SearchApi['searchContent']>(
      (projectId, query) =>
        new Promise((answer) => searches.push({ projectId, query, answer })),
    ),
    listFiles: vi.fn<SearchApi['listFiles']>(
      (projectId) => new Promise((answer) => listings.push({ projectId, answer })),
    ),
    cancel: vi.fn(async () => {}),
  }
  vi.stubGlobal('window', {
    endurance: { search: bridge, projects: { close: async () => {} } },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const store = () => useSearchStore()
const stateOf = (project: Project = app): SearchState => {
  const state = store().stateOf(project.id)
  if (!state) throw new Error('no state')
  return state
}
const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

const hits = (path: string, count = 1): FileHits => ({
  path,
  truncated: false,
  hits: Array.from({ length: count }, (_, index) => ({
    line: index + 1,
    column: 1,
    length: 1,
    preview: 'x',
    start: 0,
    end: 1,
  })),
})
const found = (
  files: FileHits[],
  rest: Partial<Extract<ContentResult, { status: 'done' }>> = {},
): ContentResult => ({
  status: 'done',
  files,
  truncated: null,
  longLines: [],
  incomplete: false,
  ...rest,
})
const listed = (files: string[]): FileListResult => ({
  status: 'done',
  files,
  truncated: null,
  incomplete: false,
})
const paths = (state: SearchState): string[] => state.files.map((file) => file.path)
const candidates = (state: SearchState): string[] => state.list.candidates.map((each) => each.path)

/** Types a query and waits until it is sent. */
async function search(query: string, project: Project = app): Promise<void> {
  store().setQuery(project.id, query)
  await wait(searchDelayMs)
}

describe('search store: the view of the left column', () => {
  it('belongs to each project, and asks for the search field when the search is chosen', () => {
    expect(stateOf().view).toBe('files')

    store().showSearch(app.id)
    store().showSearch(app.id)

    expect(stateOf()).toMatchObject({ view: 'search', focusRequests: 2 })
    expect(stateOf(other).view).toBe('files')
    store().showView(app.id, 'files')
    expect(stateOf()).toMatchObject({ view: 'files', focusRequests: 2 })
  })
})

describe('search store: content', () => {
  it('searches once the typing stops, for the last query only', async () => {
    store().setQuery(app.id, 'n')
    await wait(searchDelayMs - 50)
    store().setQuery(app.id, 'ne')
    await wait(searchDelayMs - 50)

    expect(bridge.searchContent).not.toHaveBeenCalled()
    expect(stateOf().status).toBe('searching')
    await wait(50)
    expect(bridge.searchContent).toHaveBeenCalledExactlyOnceWith(app.id, 'ne')

    searches[0]?.answer(found([hits('a.ts', 2), hits('b.ts')]))
    await settled()
    expect(stateOf()).toMatchObject({ status: 'done', notices: [], error: null })
    expect(paths(stateOf())).toEqual(['a.ts', 'b.ts'])
  })

  it('searches at once on request, and not a second time after the delay', async () => {
    store().setQuery(app.id, 'ne')
    void store().runSearch(app.id)

    await wait(searchDelayMs * 2)

    expect(bridge.searchContent).toHaveBeenCalledOnce()
  })

  it('drops the answer to a query that is not the current one', async () => {
    await search('first')
    await search('second')

    searches[1]?.answer(found([hits('second.ts')]))
    searches[0]?.answer(found([hits('first.ts')]))
    await settled()

    expect(paths(stateOf())).toEqual(['second.ts'])
  })

  it('drops an old answer that arrives while the next query waits to be sent', async () => {
    await search('first')
    store().setQuery(app.id, 'second')

    searches[0]?.answer(found([hits('first.ts')]))
    await settled()

    expect(stateOf().status).toBe('searching')
    expect(paths(stateOf())).toEqual([])
  })

  it('shows no results of the query before while the next one runs', async () => {
    await search('first')
    searches[0]?.answer(found([hits('first.ts')], { truncated: 'hits' }))
    await settled()

    await search('second')

    expect(stateOf()).toMatchObject({ status: 'searching', notices: [] })
    expect(paths(stateOf())).toEqual([])
  })

  it('keeps the results of each project to that project', async () => {
    await search('in app', app)
    useProjectsStore().activate(other.id)
    await search('in other', other)

    searches[0]?.answer(found([hits('app.ts')]))
    await settled()
    expect(paths(stateOf(other))).toEqual([])
    searches[1]?.answer(found([hits('other.ts')]))
    await settled()

    expect(paths(stateOf(app))).toEqual(['app.ts'])
    expect(paths(stateOf(other))).toEqual(['other.ts'])
    expect([stateOf(app).query, stateOf(other).query]).toEqual(['in app', 'in other'])
  })

  it('ignores an answer for a project that was closed and opened again', async () => {
    await search('old')

    await useProjectsStore().close(app.id)
    useProjectsStore().show([{ ...app }])
    expect(stateOf()).toMatchObject({ query: '', status: 'idle' })
    searches[0]?.answer(found([hits('old.ts')]))
    await settled()

    expect(stateOf().status).toBe('idle')
    expect(paths(stateOf())).toEqual([])
  })

  it('does not send a waiting query after its project closed', async () => {
    store().setQuery(app.id, 'x')

    await useProjectsStore().close(app.id)
    await wait(searchDelayMs * 2)

    expect(bridge.searchContent).not.toHaveBeenCalled()
    expect(store().stateOf(app.id)).toBeUndefined()
  })

  it('stops the search and clears the results without a query', async () => {
    await search('x')
    searches[0]?.answer(found([hits('a.ts')]))
    await settled()
    await search('xy')

    store().setQuery(app.id, '')

    expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith(app.id, 'content')
    expect(stateOf()).toMatchObject({ status: 'idle', notices: [], error: null })
    searches[1]?.answer(found([hits('late.ts')]))
    await wait(searchDelayMs * 2)
    expect(paths(stateOf())).toEqual([])
    expect(bridge.searchContent).toHaveBeenCalledTimes(2)
  })

  it('ignores that the main process cancelled a search', async () => {
    await search('x')

    searches[0]?.answer({ status: 'cancelled' })
    await settled()

    expect(stateOf()).toMatchObject({ status: 'idle', error: null })
  })

  it('says in German that ripgrep is missing, or that the search failed', async () => {
    await search('x')
    searches[0]?.answer({ status: 'failed', reason: 'rg-missing' })
    await settled()

    expect(stateOf().status).toBe('failed')
    expect(stateOf().error).toBe(
      'ripgrep (rg) wurde nicht gefunden. Die Suche braucht es, zum Beispiel mit „brew install ripgrep“ installiert.',
    )

    await search('y')
    expect(stateOf().error).toBeNull()
    searches[1]?.answer({ status: 'failed', reason: 'failed' })
    await settled()
    expect(stateOf().error).toBe('Die Suche ist fehlgeschlagen.')

    bridge.searchContent.mockRejectedValueOnce(new Error('no answer'))
    await search('z')
    expect(stateOf()).toMatchObject({ status: 'failed', error: 'Die Suche ist fehlgeschlagen.' })
  })

  it('says everything that was cut off', async () => {
    await search('x')
    searches[0]?.answer(
      found([hits('a.ts')], {
        truncated: 'hits',
        longLines: ['a.min.js', 'b.min.js', 'c.min.js', 'd.min.js', 'e.min.js'],
        incomplete: true,
      }),
    )
    await settled()

    expect(stateOf().notices).toEqual([
      'Gekürzt: Nur die ersten 2.000 Treffer werden angezeigt. Verfeinere die Suche.',
      'Gekürzt: Zu lange Zeilen fehlen, in a.min.js, b.min.js, c.min.js und 2 weiteren Dateien.',
      'Einige Dateien oder Ordner konnten nicht gelesen werden.',
    ])

    await search('y')
    searches[1]?.answer(found([], { truncated: 'time', longLines: ['a.min.js'] }))
    await settled()
    expect(stateOf().notices).toEqual([
      'Gekürzt: Die Suche wurde nach 20 Sekunden abgebrochen.',
      'Gekürzt: Zu lange Zeilen fehlen, in a.min.js.',
    ])
  })
})

describe('search store: the list of files', () => {
  it('reads the list again each time, and shows the one before meanwhile', async () => {
    void store().loadFiles(app.id)
    expect(stateOf().list.status).toBe('loading')
    listings[0]?.answer(listed(['a.ts']))
    await settled()
    expect(stateOf().list.status).toBe('ready')
    expect(candidates(stateOf())).toEqual(['a.ts'])

    void store().loadFiles(app.id)

    expect(candidates(stateOf())).toEqual(['a.ts'])
    listings[1]?.answer(listed(['a.ts', 'b.ts']))
    await settled()
    expect(candidates(stateOf())).toEqual(['a.ts', 'b.ts'])
  })

  it('keeps the prepared list when the new one holds the same files (IDE-184)', async () => {
    void store().loadFiles(app.id)
    listings[0]?.answer(listed(['a.ts', 'b.ts']))
    await settled()
    const before = stateOf().list.candidates

    void store().loadFiles(app.id)
    listings[1]?.answer(listed(['a.ts', 'b.ts']))
    await settled()

    expect(stateOf().list.status).toBe('ready')
    expect(stateOf().list.candidates).toBe(before)

    void store().loadFiles(app.id)
    listings[2]?.answer(listed(['a.ts', 'c.ts']))
    await settled()
    expect(candidates(stateOf())).toEqual(['a.ts', 'c.ts'])
  })

  it('takes only the newest answer, and keeps projects apart', async () => {
    void store().loadFiles(app.id)
    void store().loadFiles(app.id)
    void store().loadFiles(other.id)

    listings[2]?.answer(listed(['other.ts']))
    listings[1]?.answer(listed(['new.ts']))
    listings[0]?.answer(listed(['old.ts']))
    await settled()

    expect(candidates(stateOf(app))).toEqual(['new.ts'])
    expect(candidates(stateOf(other))).toEqual(['other.ts'])
  })

  it('stops a listing that is under way, and only then', async () => {
    void store().loadFiles(app.id)
    listings[0]?.answer(listed(['a.ts']))
    await settled()
    store().stopListing(app.id)
    expect(bridge.cancel).not.toHaveBeenCalled()

    void store().loadFiles(app.id)
    store().stopListing(app.id)

    expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith(app.id, 'files')
    expect(stateOf().list.status).toBe('ready')
    listings[1]?.answer({ status: 'cancelled' })
    await settled()
    expect(candidates(stateOf())).toEqual(['a.ts'])
  })

  it('forgets the old list and says why when reading fails', async () => {
    void store().loadFiles(app.id)
    listings[0]?.answer(listed(['a.ts']))
    await settled()

    void store().loadFiles(app.id)
    listings[1]?.answer({ status: 'failed', reason: 'rg-missing' })
    await settled()

    expect(stateOf().list.status).toBe('failed')
    expect(stateOf().list.error).toContain('ripgrep (rg) wurde nicht gefunden.')
    expect(candidates(stateOf())).toEqual([])
  })

  it('says when the list is not complete', async () => {
    void store().loadFiles(app.id)
    listings[0]?.answer({ status: 'done', files: ['a'], truncated: 'files', incomplete: true })
    await settled()

    expect(stateOf().list.truncated).toBe(
      'Gekürzt: Nur die ersten 100.000 Dateien werden durchsucht.',
    )
    expect(stateOf().list.incomplete).toBe(true)
  })
})
