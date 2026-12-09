import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'
import type { LoadedSession, Session } from '../../../shared/state'
import { useEditorStore } from './editor'
import { useLayoutStore } from './layout'
import { useProjectsStore } from './projects'

/**
 * What is kept across restarts, on the side of the UI: it takes over what the main process
 * has restored, and from then on tells it every change. The main process saves it.
 */
export const useStateStore = defineStore('state', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const layout = useLayoutStore()
  const ready = shallowRef(false)
  const restoreOnStart = shallowRef(true)
  const notice = shallowRef<string | null>(null)

  const session = (): Session => ({
    activeProjectId: projects.activeId,
    projects: projects.projects.map(({ id }) => ({
      projectId: id,
      ...editor.sessionOf(id),
      ...(projects.isParked(id) ? { parked: true as const } : {}),
    })),
    panes: layout.preferred,
    bottomShown: layout.bottomShown,
  })

  function apply(loaded: LoadedSession): void {
    for (const { projectId, files, activeFile } of loaded.projects) {
      editor.restoreTabs(projectId, files, activeFile)
    }
    // The order of the tabs and which are parked (IDE-127).
    projects.restoreLayout(
      loaded.projects.map(({ projectId, parked }) => ({ projectId, parked: parked === true })),
    )
    if (loaded.panes) layout.preferred = { ...loaded.panes }
    if (loaded.bottomShown) layout.bottomShown = { ...loaded.bottomShown }
    if (loaded.activeProjectId !== null) projects.activate(loaded.activeProjectId)
    restoreOnStart.value = loaded.restoreOnStart
    notice.value = loaded.notices.join(' ') || null
  }

  function report(): void {
    // As text, so that only a real change is sent, and as a plain copy: a reactive object
    // cannot cross the bridge. Sent at once, so that quitting right after loses nothing.
    watch(
      () => JSON.stringify(session()),
      (current) => {
        window.endurance.state
          .report(JSON.parse(current) as Session)
          .catch((cause: unknown) => console.error(cause))
      },
      { immediate: true },
    )
  }

  /** Brings back the open projects with what was in them. Call once. */
  async function start(): Promise<void> {
    let loaded: LoadedSession | null = null
    try {
      // First: it is what opens the projects of the last run.
      loaded = await window.endurance.state.load()
    } catch (cause) {
      console.error(cause)
    }
    await projects.load()
    if (loaded) {
      apply(loaded)
      // Only now: an earlier report would replace what was saved with an empty window.
      report()
    } else {
      notice.value = 'Der Zustand vom letzten Mal konnte nicht geladen werden.'
    }
    ready.value = true
  }

  async function setRestoreOnStart(restore: boolean): Promise<void> {
    const before = restoreOnStart.value
    restoreOnStart.value = restore
    try {
      await window.endurance.state.setRestoreOnStart(restore)
    } catch (cause) {
      console.error(cause)
      restoreOnStart.value = before
      notice.value = 'Die Einstellung konnte nicht gespeichert werden.'
    }
  }

  return {
    /** Whether the window can be drawn: the open projects and their tabs are there. */
    ready: computed(() => ready.value),
    restoreOnStart: computed(() => restoreOnStart.value),
    /** What could not be restored or saved, in German. */
    notice: computed(() => notice.value),
    dismissNotice: (): void => {
      notice.value = null
    },
    start,
    setRestoreOnStart,
  }
})
