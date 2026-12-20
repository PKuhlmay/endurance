import { defineStore } from 'pinia'
import { markRaw, onScopeDispose, reactive } from 'vue'
import {
  searchLimits,
  type ContentResult,
  type FileHits,
  type FileListResult,
  type SearchFailure,
} from '../../../shared/search'
import { t } from '../i18n'
import { prepare, type Candidate } from '../search/fuzzy'
import { useLayoutStore } from './layout'
import { createProjectStates } from './project-state'

/** What the left column shows. */
export type LeftView = 'files' | 'search' | 'usages' | 'problems'

/** The list of file names behind quick open. */
export interface FileListState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  /** While loading, the list from before. */
  candidates: readonly Candidate[]
  /** Why the list is not complete, in German. */
  truncated: string | null
  /** Some folders or files could not be read. */
  incomplete: boolean
  error: string | null
}

export interface SearchState {
  view: LeftView
  /** Counts the requests to put the cursor into the search field. */
  focusRequests: number
  /** What is in the search field. */
  query: string
  /** "searching" from the moment the query changes until its answer is there. */
  status: 'idle' | 'searching' | 'done' | 'failed'
  /** The results of the current query, or of the one just replaced while nothing is sent. */
  files: readonly FileHits[]
  /** What was left out, in German. */
  notices: string[]
  error: string | null
  list: FileListState
}

/** How long the typing has to pause before a search starts. */
export const searchDelayMs = 250

const namedLongLines = 3

const failureText = (reason: SearchFailure): string =>
  reason === 'rg-missing' ? t('search.failure.rgMissing') : t('search.failure.failed')

const unreadable = (): string => t('search.unreadable')
const timedOut = (): string => t('search.timedOut', { seconds: searchLimits.timeoutMs / 1000 })

type Done<Result> = Extract<Result, { status: 'done' }>

function noticesOf({ truncated, longLines, incomplete }: Done<ContentResult>): string[] {
  const notices: string[] = []
  if (truncated === 'hits') notices.push(t('search.truncatedHits', { hits: searchLimits.hits }))
  if (truncated === 'time') notices.push(timedOut())
  if (longLines.length > 0) {
    const names = longLines.slice(0, namedLongLines).join(', ')
    const others = longLines.length - namedLongLines
    notices.push(
      others > 0
        ? t('search.longLinesMore', { names, others })
        : t('search.longLines', { names }),
    )
  }
  if (incomplete) notices.push(unreadable())
  return notices
}

const truncatedList = ({ truncated }: Done<FileListResult>): string | null => {
  if (truncated === 'files') return t('search.truncatedFiles', { files: searchLimits.files })
  return truncated === 'time' ? timedOut() : null
}

/** What the store keeps for one project, beyond what the UI reads. */
interface Pending {
  state: SearchState
  /** The search that waits for the typing to pause. */
  timer: ReturnType<typeof setTimeout> | undefined
  /** Only the answer that carries the newest number counts. */
  contentRequest: number
  listRequest: number
}

/** Quick open and the project search, and which of tree and search the left column shows. */
export const useSearchStore = defineStore('search', () => {
  // A view is shown in the left column, which is unfolded for it (IDE-175).
  const layout = useLayoutStore()
  const pending = new Map<SearchState, Pending>()
  const states = createProjectStates(() => {
    const state = reactive<SearchState>({
      view: 'files',
      focusRequests: 0,
      query: '',
      status: 'idle',
      files: markRaw([]),
      notices: [],
      error: null,
      list: {
        status: 'idle',
        candidates: markRaw([]),
        truncated: null,
        incomplete: false,
        error: null,
      },
    })
    const kept: Pending = { state, timer: undefined, contentRequest: 0, listRequest: 0 }
    pending.set(state, kept)
    onScopeDispose(() => {
      clearTimeout(kept.timer)
      pending.delete(state)
    })
    return state
  })

  function pendingOf(projectId: string): Pending | undefined {
    const state = states.of(projectId)
    return state && pending.get(state)
  }

  /** Whether the project is still open, and not closed and opened again in the meantime. */
  const isAlive = (kept: Pending): boolean => pending.get(kept.state) === kept

  const cancel = (projectId: string, kind: 'files' | 'content'): void => {
    window.endurance.search.cancel(projectId, kind).catch((cause: unknown) => console.error(cause))
  }

  function showView(projectId: string, view: LeftView): void {
    const state = states.of(projectId)
    if (!state) return
    state.view = view
    layout.reveal('left')
  }

  /** Brings the search to the left column, with the cursor in its field. */
  function showSearch(projectId: string): void {
    const state = states.of(projectId)
    if (!state) return
    state.view = 'search'
    layout.reveal('left')
    state.focusRequests++
  }

  function clearResults({ state }: Pending): void {
    state.files = markRaw([])
    state.notices = []
    state.error = null
  }

  /** Searches for what is in the field now. */
  async function runSearch(projectId: string): Promise<void> {
    const kept = pendingOf(projectId)
    if (!kept) return
    const { state } = kept
    clearTimeout(kept.timer)
    if (state.query === '') return
    const request = ++kept.contentRequest
    state.status = 'searching'
    clearResults(kept)

    let result: ContentResult
    try {
      result = await window.endurance.search.searchContent(projectId, state.query)
    } catch (cause) {
      console.error(cause)
      result = { status: 'failed', reason: 'failed' }
    }
    if (!isAlive(kept) || kept.contentRequest !== request) return

    if (result.status === 'cancelled') {
      state.status = 'idle'
    } else if (result.status === 'failed') {
      state.status = 'failed'
      state.error = failureText(result.reason)
    } else {
      state.status = 'done'
      state.files = markRaw(result.files)
      state.notices = noticesOf(result)
    }
  }

  /** Takes over what was typed, and searches for it once the typing pauses. */
  function setQuery(projectId: string, query: string): void {
    const kept = pendingOf(projectId)
    if (!kept || kept.state.query === query) return
    const { state } = kept
    state.query = query
    clearTimeout(kept.timer)
    // From here on, an answer on its way is to an old query.
    kept.contentRequest++
    state.error = null
    if (query === '') {
      cancel(projectId, 'content')
      state.status = 'idle'
      clearResults(kept)
      return
    }
    state.status = 'searching'
    kept.timer = setTimeout(() => void runSearch(projectId), searchDelayMs)
  }

  /** Reads the list of files (again). */
  async function loadFiles(projectId: string): Promise<void> {
    const kept = pendingOf(projectId)
    if (!kept) return
    const { list } = kept.state
    const request = ++kept.listRequest
    list.status = 'loading'
    list.error = null

    let result: FileListResult
    try {
      result = await window.endurance.search.listFiles(projectId)
    } catch (cause) {
      console.error(cause)
      result = { status: 'failed', reason: 'failed' }
    }
    if (!isAlive(kept) || kept.listRequest !== request) return

    if (result.status === 'cancelled') {
      list.status = list.candidates.length > 0 ? 'ready' : 'idle'
    } else if (result.status === 'failed') {
      list.status = 'failed'
      list.candidates = markRaw([])
      list.truncated = null
      list.incomplete = false
      list.error = failureText(result.reason)
    } else {
      list.status = 'ready'
      // The same files as before: nothing to prepare again, and nothing for quick open to rank
      // anew (a project of 100,000 files is read at every opening).
      const same =
        list.candidates.length === result.files.length &&
        list.candidates.every((each, index) => each.path === result.files[index])
      if (!same) list.candidates = markRaw(prepare(result.files))
      list.truncated = truncatedList(result)
      list.incomplete = result.incomplete
    }
  }

  /** For when nobody waits for the list any more. */
  function stopListing(projectId: string): void {
    const kept = pendingOf(projectId)
    if (!kept || kept.state.list.status !== 'loading') return
    kept.listRequest++
    kept.state.list.status = kept.state.list.candidates.length > 0 ? 'ready' : 'idle'
    cancel(projectId, 'files')
  }

  /** To read from outside the store; changes go through the actions. */
  const stateOf: (projectId: string) => Readonly<SearchState> | undefined = states.of

  return { stateOf, showView, showSearch, setQuery, runSearch, loadFiles, stopListing }
})
