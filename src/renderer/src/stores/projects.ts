import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { Project } from '../../../shared/projects'

/**
 * Asked before a project tab closes. Resolve to false to keep it open, after asking the user
 * if need be. An error keeps the tab open as well.
 */
export type CloseGuard = (project: Project) => boolean | Promise<boolean>

/** Told after the tab is gone, before the main process ends the access to its folder. */
type CloseListener = (project: Project) => void

const openFailed = (folders: string[]): string =>
  `Ordner konnte nicht geöffnet werden: ${folders.join(', ')}`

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
  const closing = new Map<string, Promise<boolean>>()

  const find = (id: string): Project | undefined => open.value.find((each) => each.id === id)

  const active = computed(() =>
    activeProjectId.value === null ? null : (find(activeProjectId.value) ?? null),
  )

  function activate(id: string): void {
    if (find(id)) activeProjectId.value = id
  }

  /** Adds tabs for projects that have none yet, at the end. */
  function add(projects: readonly Project[]): void {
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
    try {
      add(await window.endurance.projects.list())
      const first = open.value[0]
      if (activeProjectId.value === null && first) activate(first.id)
    } catch (cause) {
      console.error(cause)
      error.value = 'Die geöffneten Projekte konnten nicht geladen werden.'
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
      error.value = 'Der Ordner-Dialog konnte nicht geöffnet werden.'
      return false
    }
  }

  /**
   * Opens folders as tabs and shows the first. Only works for folders that the main process
   * has allowed. Returns the paths that could not be opened.
   */
  async function openPaths(paths: readonly string[]): Promise<string[]> {
    const opened: Project[] = []
    const failed: string[] = []
    for (const path of paths) {
      try {
        opened.push(await window.endurance.projects.openPath(path))
      } catch (cause) {
        console.error(cause)
        failed.push(path)
      }
    }
    show(opened)
    error.value = failed.length > 0 ? openFailed(failed) : null
    return failed
  }

  async function runClose(project: Project): Promise<boolean> {
    try {
      for (const guard of [...guards]) {
        if (!(await guard(project))) return false
      }
    } catch (cause) {
      console.error(cause)
      error.value = `„${project.name}“ bleibt offen: Beim Schließen ist ein Fehler aufgetreten.`
      return false
    }

    const index = open.value.findIndex((each) => each.id === project.id)
    const rest = open.value.filter((each) => each.id !== project.id)
    if (activeProjectId.value === project.id) {
      // The right neighbour moves into its place; after the last tab it is the left one.
      activeProjectId.value = (rest[index] ?? rest[index - 1])?.id ?? null
    }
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
      error.value = `„${project.name}“ konnte nicht vollständig geschlossen werden.`
    }
    return true
  }

  /** Closes a project tab, unless a guard objects. Resolves to whether it was closed. */
  function close(id: string): Promise<boolean> {
    const pending = closing.get(id)
    if (pending) return pending
    const project = find(id)
    if (!project) return Promise.resolve(false)
    const result = runClose(project).finally(() => closing.delete(id))
    closing.set(id, result)
    return result
  }

  return {
    /** The open projects in tab order. */
    projects: computed(() => open.value),
    activeId: computed(() => activeProjectId.value),
    active,
    /** Whether the open projects are known. */
    loaded: computed(() => loaded.value),
    /** What went wrong last, in German for the UI. */
    error: computed(() => error.value),
    find,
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
