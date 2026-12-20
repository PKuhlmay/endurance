import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import {
  openFailurePrefix,
  type OpenFailure,
  type OpenFailureReason,
  type Project,
} from '../../../shared/projects'
import { t } from '../i18n'
import { singleFlight } from './single-flight'
import { neighbourAfterClose } from './tab-set'

/**
 * Asked before a project tab closes. Resolve to false to keep it open, after asking the user
 * if need be. An error keeps the tab open as well.
 */
export type CloseGuard = (project: Project) => boolean | Promise<boolean>

/** Told after the tab is gone, before the main process ends the access to its folder. */
type CloseListener = (project: Project) => void

/** Told when a project's folder has become trusted: the place to start what waited for it. */
type TrustListener = (project: Project) => void

/** One line per folder, each with its own reason (IDE-195). */
const openFailed = (failures: readonly OpenFailure[]): string =>
  failures
    .map(({ path, reason }) =>
      t('projects.error.openFailed', { path, reason: t(`projects.error.reason.${reason}`) }),
    )
    .join('\n')

/** The reason the main process put at the end of a rejection of `openPath`. */
function reasonOf(cause: unknown): OpenFailureReason {
  const text = cause instanceof Error ? cause.message : String(cause)
  const found = text.match(new RegExp(`${openFailurePrefix}(missing|not-a-folder|denied|failed)`))
  return (found?.[1] as OpenFailureReason | undefined) ?? 'failed'
}

function register<T>(set: Set<T>, entry: T): () => void {
  set.add(entry)
  return () => {
    set.delete(entry)
  }
}

export const useProjectsStore = defineStore('projects', () => {
  const open = shallowRef<readonly Project[]>([])
  const activeProjectId = ref<string | null>(null)
  const loaded = ref(false)
  const error = ref<string | null>(null)

  const guards = new Set<CloseGuard>()
  const closeListeners = new Set<CloseListener>()
  /** A second ask while a project closes gets the answer of the first. */
  const closeOnce = singleFlight<string, boolean>()

  /**
   * The open projects by id. As long as the same project objects are open, in whatever order,
   * it is the same map: whoever looks up one project is not woken when tabs are moved or parked,
   * which would wake the computations of every project (IDE-183).
   */
  let known = new Map<string, Project>()
  const byId = computed(() => {
    const list = open.value
    if (list.length !== known.size || list.some((each) => known.get(each.id) !== each)) {
      known = new Map(list.map((each) => [each.id, each]))
    }
    return known
  })
  const find = (id: string): Project | undefined => byId.value.get(id)

  const active = computed(() =>
    activeProjectId.value === null ? null : (find(activeProjectId.value) ?? null),
  )

  function activate(id: string): void {
    if (find(id)) activeProjectId.value = id
  }

  // --- Order and parking (IDE-127) ------------------------------------------------------
  //
  // `open` is the tab order. A parked project is only shown in a group of its own: the two
  // groups are views of that one list, so the order within each is the order in `open`.

  const parkedIds = shallowRef<ReadonlySet<string>>(new Set())
  const isParked = (id: string): boolean => parkedIds.value.has(id)
  const unparked = computed(() => open.value.filter((each) => !parkedIds.value.has(each.id)))
  const parked = computed(() => open.value.filter((each) => parkedIds.value.has(each.id)))
  const groupOf = (id: string): readonly Project[] => (isParked(id) ? parked.value : unparked.value)

  function setParked(id: string, value: boolean): void {
    if (isParked(id) === value) return
    const next = new Set(parkedIds.value)
    if (value) next.add(id)
    else next.delete(id)
    parkedIds.value = next
  }

  /**
   * Puts a project into the parked group or the active one, before another project of that
   * group, or at its end. Nothing about the project itself changes, and it stays active if it is.
   */
  function place(id: string, toParked: boolean, before: string | null = null): void {
    const project = find(id)
    if (!project) return
    const rest = open.value.filter((each) => each.id !== id)
    // Only a project of the target group is a place to go before.
    const target = before !== null && isParked(before) === toParked ? before : null
    const index = target === null ? -1 : rest.findIndex((each) => each.id === target)
    open.value =
      index < 0 ? [...rest, project] : [...rest.slice(0, index), project, ...rest.slice(index)]
    setParked(id, toParked)
  }

  const park = (id: string): void => place(id, true)
  const unpark = (id: string): void => place(id, false)

  /** The project next to this one in its own group, in that direction. */
  function neighbour(id: string, direction: 'left' | 'right'): Project | undefined {
    const group = groupOf(id)
    const index = group.findIndex((each) => each.id === id)
    return index < 0 ? undefined : group[index + (direction === 'left' ? -1 : 1)]
  }

  const canMove = (id: string, direction: 'left' | 'right'): boolean =>
    neighbour(id, direction) !== undefined

  /** One place within its group; nothing past the edge. */
  function move(id: string, direction: 'left' | 'right'): void {
    const next = neighbour(id, direction)
    if (!next) return
    if (direction === 'left') {
      place(id, isParked(id), next.id)
      return
    }
    const group = groupOf(id)
    place(id, isParked(id), group[group.findIndex((each) => each.id === next.id) + 1]?.id ?? null)
  }

  /**
   * Takes over the order and the parked state of the last run. Projects that are not named
   * stay after the named ones, in their order.
   */
  function restoreLayout(layout: readonly { projectId: string; parked: boolean }[]): void {
    const rank = (project: Project): number => {
      const index = layout.findIndex((each) => each.projectId === project.id)
      return index < 0 ? layout.length : index
    }
    // `sort` is stable.
    open.value = [...open.value].sort((a, b) => rank(a) - rank(b))
    parkedIds.value = new Set(
      layout.filter((each) => each.parked && find(each.projectId)).map((each) => each.projectId),
    )
  }

  // --- Trust (IDE-130) --------------------------------------------------------------------

  const trustListeners = new Set<TrustListener>()
  /** The way to stop listening for trust the main process grants, once `load` has started it. */
  let stopTrust: (() => void) | null = null
  onScopeDispose(() => stopTrust?.())

  /** Whether the main process keeps this project restricted. What it does not say is not. */
  const isRestricted = (id: string): boolean => find(id)?.trusted === false

  /** Takes over what the main process says about a project's trust, and tells who wants to know. */
  function setTrust(project: Project): void {
    const known = find(project.id)
    if (!known || known.trusted === project.trusted) return
    const next = { ...known, trusted: project.trusted }
    open.value = open.value.map((each) => (each.id === project.id ? next : each))
    if (project.trusted === true) {
      for (const listener of [...trustListeners]) {
        try {
          listener(next)
        } catch (cause) {
          console.error(cause)
        }
      }
    }
  }

  /**
   * Asks the main process to show the native question. The answer comes back as an event too,
   * and the project is not trusted before the user has said yes there.
   */
  async function askTrust(id: string): Promise<boolean> {
    try {
      const trusted = await window.endurance.projects.askTrust(id)
      const project = find(id)
      if (trusted && project) setTrust({ ...project, trusted: true })
      return trusted
    } catch (cause) {
      console.error(cause)
      error.value = t('projects.error.trustFailed')
      return false
    }
  }

  /** Adds tabs for projects that have none yet, at the end; takes over the trust of the others. */
  function add(projects: readonly Project[]): void {
    for (const project of projects) setTrust(project)
    const added = projects.filter((project) => !find(project.id))
    if (added.length > 0) open.value = [...open.value, ...added]
  }

  /**
   * Shows projects that the main process has opened: adds the missing tabs and activates the
   * first of the given ones.
   */
  function show(projects: readonly Project[]): void {
    add(projects)
    const first = projects[0]
    if (first) activate(first.id)
  }

  /** The projects that the main process has open, for example after a reload of the page. */
  async function load(): Promise<void> {
    stopTrust ??= window.endurance.projects.onTrustChanged(setTrust)
    try {
      add(await window.endurance.projects.list())
      const first = open.value[0]
      if (activeProjectId.value === null && first) activate(first.id)
    } catch (cause) {
      console.error(cause)
      error.value = t('projects.error.load')
    } finally {
      loaded.value = true
    }
  }

  /** Resolves to whether the user chose a folder that is open now. */
  async function openFromDialog(): Promise<boolean> {
    try {
      const { opened, failed } = await window.endurance.projects.openDialog()
      show(opened)
      if (failed.length > 0) error.value = openFailed(failed)
      else if (opened.length > 0) error.value = null
      return opened.length > 0
    } catch (cause) {
      console.error(cause)
      error.value = t('common.folderDialogFailed')
      return false
    }
  }

  /**
   * Opens folders as tabs and shows the first. Only works for folders that the main process
   * has allowed. Returns the paths that could not be opened.
   */
  async function openPaths(paths: readonly string[]): Promise<string[]> {
    const opened: Project[] = []
    const failed: OpenFailure[] = []
    for (const path of paths) {
      try {
        opened.push(await window.endurance.projects.openPath(path))
      } catch (cause) {
        console.error(cause)
        failed.push({ path, reason: reasonOf(cause) })
      }
    }
    show(opened)
    error.value = failed.length > 0 ? openFailed(failed) : null
    return failed.map(({ path }) => path)
  }

  async function runClose(project: Project): Promise<boolean> {
    try {
      for (const guard of [...guards]) {
        if (!(await guard(project))) return false
      }
    } catch (cause) {
      console.error(cause)
      error.value = t('projects.error.closeFailed', { name: project.name })
      return false
    }

    const rest = open.value.filter((each) => each.id !== project.id)
    if (activeProjectId.value === project.id) {
      // The right neighbour moves into its place; after the last tab it is the left one. That
      // is as the tabs are shown (IDE-127): the active group, then the parked one.
      const shown = [...unparked.value, ...parked.value]
      const index = shown.findIndex((each) => each.id === project.id)
      const others = shown.filter((each) => each.id !== project.id)
      activeProjectId.value = neighbourAfterClose(others, index)?.id ?? null
    }
    setParked(project.id, false)
    open.value = rest
    for (const listener of closeListeners) {
      try {
        listener(project)
      } catch (cause) {
        console.error(cause)
      }
    }

    // Last, so that the cleanup above can still tell the main process what to stop.
    try {
      await window.endurance.projects.close(project.id)
      error.value = null
    } catch (cause) {
      console.error(cause)
      error.value = t('projects.error.closeIncomplete', { name: project.name })
    }
    return true
  }

  /** Closes a project tab, unless a guard objects. Resolves to whether it was closed. */
  function close(id: string): Promise<boolean> {
    return closeOnce(id, () => {
      const project = find(id)
      return project ? runClose(project) : Promise.resolve(false)
    })
  }

  return {
    /** The open projects in tab order, both groups together. */
    projects: computed(() => open.value),
    activeId: computed(() => activeProjectId.value),
    active,
    /** Whether the open projects are known. */
    loaded: computed(() => loaded.value),
    /** What went wrong last, in German for the UI. */
    error: computed(() => error.value),
    /** The × of the notice: forgets what went wrong. */
    dismissError: (): void => {
      error.value = null
    },
    /** The projects of the active group, in tab order (IDE-127). */
    unparked,
    /** The projects of the parked group, in tab order. */
    parked,
    isParked,
    canMove,
    move,
    park,
    unpark,
    place,
    restoreLayout,
    find,
    isRestricted,
    askTrust,
    /** Called with the project after the user has trusted its folder. */
    onDidTrust: (listener: TrustListener) => register(trustListeners, listener),
    load,
    openFromDialog,
    openPaths,
    show,
    activate,
    close,
    registerCloseGuard: (guard: CloseGuard) => register(guards, guard),
    onDidClose: (listener: CloseListener) => register(closeListeners, listener),
  }
})
