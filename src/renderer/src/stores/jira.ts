import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  allFilter,
  allFilterId,
  defaultJiraView,
  type JiraFilter,
  type JiraIssue,
  type JiraIssuesResult,
  type JiraSignInResult,
  type JiraStatus,
  type JiraView,
} from '../../../shared/jira'
import { message, type LocalizedText } from '../../../shared/i18n'
import { buildJiraTree } from '../../../shared/jira-tree'
import { locale, t } from '../i18n'
import { moveFilter as moveFilterInRow } from '../jira/filter-order'

/** What the window shows of the tickets of one project. */
export type JiraList =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | {
      kind: 'ready'
      issues: JiraIssue[]
      doneChildren: Record<string, number>
      /** Jira has more open tickets than the list holds. */
      truncated: boolean
    }
  /** No key yet, or Jira said no: `message` is written with `show` where it is displayed. */
  | { kind: 'problem'; message: LocalizedText; needsKey: boolean }

/** The tickets of the Jira project of the project in front, read only. */
export const useJiraStore = defineStore('jira', () => {
  /** Null until the main process has answered. */
  const status = ref<JiraStatus | null>(null)
  const projectKey = ref<string | null>(null)
  const list = ref<JiraList>({ kind: 'idle' })
  /** The project the tickets in a ready `list` belong to; null while there are none. */
  const listProjectId = ref<string | null>(null)
  const signInError = ref<LocalizedText | null>(null)
  /** Whether a sign-in is on its way; the button waits for it. */
  const signingIn = ref(false)
  const keyError = ref<string | null>(null)
  /** What the window was resized to; kept while the app runs. */
  const windowSize = ref({ width: 560, height: 600 })
  /** Whether the window is pinned: open beside the work, not modal. Kept while the app runs. */
  const windowPinned = ref(false)

  /** Folded rows and saved filters of the Jira project; kept by the main process. */
  const view = ref<JiraView>(defaultJiraView(locale.value))
  /** The search box; not kept. */
  const search = ref('')
  /** Every status of the Jira project, as Jira lists them; empty until known. */
  const projectStatuses = ref<string[]>([])

  const activeFilter = computed<JiraFilter>(
    () =>
      view.value.filters.find(({ id }) => id === view.value.activeFilter) ??
      view.value.filters[0] ??
      // The main process keeps "Alles offen" in every view; this is only for a view without one.
      allFilter(locale.value),
  )
  const tree = computed(() =>
    list.value.kind === 'ready'
      ? buildJiraTree(list.value.issues, list.value.doneChildren, activeFilter.value, search.value)
      : { epics: [], loose: [] },
  )

  /** Whether `refresh` is fetching the tickets again; the old list stays in view meanwhile. */
  const refreshing = ref(false)

  // Only the answer to the latest request counts: the user may switch projects meanwhile.
  let request = 0
  // The same for the view: only the answer to the latest change, of the project in front, counts.
  let viewRequest = 0
  let frontProjectId: string | null = null

  /** The list as the window shows it for an answer of Jira. */
  function listOf(result: JiraIssuesResult): JiraList {
    return result.ok
      ? {
          kind: 'ready',
          issues: result.issues,
          doneChildren: result.doneChildren,
          truncated: result.truncated,
        }
      : { kind: 'problem', message: result.message, needsKey: result.problem === 'no-project-key' }
  }

  /**
   * What the window does when it opens (and when another project comes to the front). With the
   * ready list of this very project it shows it at once, with the folded rows, the filter in use
   * and the search as they were, and fetches the tickets again in the background (`refresh`).
   * Otherwise (another project, no list, a problem) it loads like `load`.
   */
  function open(projectId: string): Promise<void> {
    if (list.value.kind === 'ready' && listProjectId.value === projectId) return refresh(projectId)
    return load(projectId)
  }

  async function load(projectId: string): Promise<void> {
    const mine = ++request
    refreshing.value = false
    list.value = { kind: 'loading' }
    listProjectId.value = null
    // What belongs to the project that was left must not stay for this one.
    frontProjectId = projectId
    projectStatuses.value = []
    try {
      const current = await window.endurance.jira.status()
      if (mine !== request) return
      status.value = current
      projectKey.value = await window.endurance.jira.projectKey(projectId)
      if (mine !== request) return
      if (!current.signedIn) {
        list.value = { kind: 'idle' }
        return
      }
      const kept = await window.endurance.jira.view(projectId)
      if (mine !== request) return
      viewRequest++
      view.value = kept
      search.value = ''
      const result = await window.endurance.jira.issues(projectId)
      if (mine !== request) return
      list.value = listOf(result)
      if (result.ok) {
        listProjectId.value = projectId
        await loadStatuses(projectId, mine)
      }
    } catch (cause) {
      console.error(cause)
      if (mine === request) {
        list.value = { kind: 'problem', message: message('jira.unreachable'), needsKey: false }
      }
    }
  }

  /** Asks for the statuses of the project; the list is already shown, so this never blocks it. */
  async function loadStatuses(projectId: string, mine: number): Promise<void> {
    try {
      const all = await window.endurance.jira.statuses(projectId)
      if (mine === request) projectStatuses.value = all
    } catch (cause) {
      // The filter dialog falls back to the statuses of the tickets; the list stays.
      console.error(cause)
    }
  }

  /**
   * Fetches the tickets again and swaps the list when they are there. Unlike `load`, the old list
   * stays in view meanwhile, and the folded rows, the filter in use and the search stay as they
   * are. Without a list to keep (still loading, or a problem), it loads like `load`.
   */
  async function refresh(projectId: string): Promise<void> {
    if (list.value.kind !== 'ready') return load(projectId)
    if (refreshing.value) return
    const mine = ++request
    refreshing.value = true
    try {
      const result = await window.endurance.jira.issues(projectId)
      if (mine !== request) return
      list.value = listOf(result)
    } catch (cause) {
      console.error(cause)
      if (mine === request) {
        list.value = { kind: 'problem', message: message('jira.unreachable'), needsKey: false }
      }
    } finally {
      if (mine === request) refreshing.value = false
    }
  }

  async function signIn(
    projectId: string,
    site: string,
    email: string,
    token: string,
  ): Promise<void> {
    if (signingIn.value) return
    signInError.value = null
    signingIn.value = true
    let result: JiraSignInResult
    try {
      result = await window.endurance.jira.signIn(site, email, token)
    } catch (cause) {
      console.error(cause)
      signInError.value = message('jira.unreachable')
      return
    } finally {
      signingIn.value = false
    }
    if (!result.ok) {
      signInError.value = result.message
      return
    }
    status.value = result.status
    await load(projectId)
  }

  async function signOut(): Promise<void> {
    request++
    refreshing.value = false
    try {
      status.value = await window.endurance.jira.signOut()
    } catch (cause) {
      // Still signed in: the window stays as it is.
      console.error(cause)
      return
    }
    list.value = { kind: 'idle' }
    listProjectId.value = null
  }

  async function setProjectKey(projectId: string, text: string): Promise<void> {
    keyError.value = null
    let kept: string | null
    try {
      kept = await window.endurance.jira.setProjectKey(projectId, text.trim() === '' ? null : text)
    } catch (cause) {
      console.error(cause)
      keyError.value = t('jira.unreachable')
      return
    }
    if (text.trim() !== '' && kept?.toLowerCase() !== text.trim().toLowerCase()) {
      keyError.value = t('jira.invalidKey')
      return
    }
    projectKey.value = kept
    await load(projectId)
  }

  const openIssue = (projectId: string, key: string): Promise<void> =>
    window.endurance.jira.openIssue(projectId, key)

  /** Changes the view at once and has the main process keep it. */
  async function changeView(projectId: string, next: JiraView): Promise<void> {
    const mine = ++viewRequest
    view.value = next
    try {
      // A reactive proxy cannot cross the bridge; plain JSON can.
      const kept = await window.endurance.jira.setView(projectId, JSON.parse(JSON.stringify(next)))
      // An older answer, or one for a project that is no longer in front, is not the view now.
      if (mine === viewRequest && projectId === frontProjectId) view.value = kept
    } catch (cause) {
      // The change shows but is not kept.
      console.error(cause)
    }
  }

  const useFilter = (projectId: string, id: string): Promise<void> =>
    changeView(projectId, { ...view.value, activeFilter: id })

  /** Saves a new filter (an unused id) or replaces the one with this id; and uses it. */
  function saveFilter(projectId: string, filter: JiraFilter): Promise<void> {
    const exists = view.value.filters.some(({ id }) => id === filter.id)
    const filters = exists
      ? view.value.filters.map((each) => (each.id === filter.id ? filter : each))
      : [...view.value.filters, filter]
    return changeView(projectId, { ...view.value, filters, activeFilter: filter.id })
  }

  /** "Alles offen" cannot be deleted. */
  function deleteFilter(projectId: string, id: string): Promise<void> {
    if (id === allFilterId) return Promise.resolve()
    return changeView(projectId, {
      ...view.value,
      filters: view.value.filters.filter((each) => each.id !== id),
      activeFilter: view.value.activeFilter === id ? allFilterId : view.value.activeFilter,
    })
  }

  /** Puts the filter at place `to` of the row (see `moveFilter`). The filter in use stays in use. */
  function moveFilter(projectId: string, id: string, to: number): Promise<void> {
    const filters = moveFilterInRow(view.value.filters, id, to)
    if (filters === view.value.filters) return Promise.resolve()
    return changeView(projectId, { ...view.value, filters })
  }

  function toggleFold(projectId: string, id: string): Promise<void> {
    const folded = new Set(view.value.collapsed)
    if (!folded.delete(id)) folded.add(id)
    return changeView(projectId, { ...view.value, collapsed: [...folded] })
  }

  return {
    view,
    search,
    projectStatuses,
    activeFilter,
    tree,
    useFilter,
    saveFilter,
    deleteFilter,
    moveFilter,
    toggleFold,
    status,
    projectKey,
    list,
    signInError,
    signingIn,
    keyError,
    windowSize,
    windowPinned,
    refreshing,
    open,
    load,
    refresh,
    signIn,
    signOut,
    setProjectKey,
    openIssue,
  }
})
