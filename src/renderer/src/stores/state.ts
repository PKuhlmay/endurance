import { defineStore } from 'pinia'
import { computed, getCurrentScope, onScopeDispose, shallowRef, watch } from 'vue'
import type { LoadedSession, Session } from '../../../shared/state'
import { message, type LocalizedText } from '../../../shared/i18n'
import { isPageHidden } from '../while-visible'
import { useEditorStore } from './editor'
import { useFilesStore } from './files'
import { useFontsStore } from './fonts'
import { useLayoutStore } from './layout'
import { useProjectsStore } from './projects'

/** How often the saved state is asked for, and how long to wait between two tries. */
const loadAttempts = 3
const loadRetryMs = 300

/**
 * What is kept across restarts, on the side of the UI: it takes over what the main process
 * has restored, and from then on tells it every change. The main process saves it.
 */
export const useStateStore = defineStore('state', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const layout = useLayoutStore()
  const files = useFilesStore()
  const fonts = useFontsStore()
  const ready = shallowRef(false)
  const restoreOnStart = shallowRef(true)
  // As they came, so that `show` writes them in the language that is active when they are read.
  const notices = shallowRef<LocalizedText[]>([])
  // What `report` makes is made after an await, outside any scope: it is run in this one, so that
  // it ends with the store (IDE-197).
  const scope = getCurrentScope()
  let started = false

  const session = (): Session => ({
    activeProjectId: projects.activeId,
    projects: projects.projects.map(({ id }) => {
      const view = files.viewOf(id)
      return {
        projectId: id,
        ...editor.sessionOf(id),
        ...(projects.isParked(id) ? { parked: true as const } : {}),
        // Only once it has been brought back (IDE-196); the main process keeps what it has.
        ...(view ? { view } : {}),
      }
    }),
    panes: layout.preferred,
    bottomShown: layout.bottomShown,
    foldedColumns: layout.folded,
    fonts: fonts.sizes,
  })

  function apply(loaded: LoadedSession): void {
    for (const { projectId, files, activeFile } of loaded.projects) {
      editor.restoreTabs(projectId, files, activeFile)
    }
    // The order of the tabs and which are parked (IDE-127).
    projects.restoreLayout(
      loaded.projects.map(({ projectId, parked }) => ({ projectId, parked: parked === true })),
    )
    layout.take(loaded)
    if (loaded.fonts) fonts.take(loaded.fonts)
    if (loaded.activeProjectId !== null) projects.activate(loaded.activeProjectId)
    restoreOnStart.value = loaded.restoreOnStart
    notices.value = loaded.notices
  }

  /** Reports within this long after the first change of a burst, e.g. every cursor step. */
  const reportDelayMs = 500
  let reportTimer: ReturnType<typeof setTimeout> | undefined
  let lastReport: string | null = null

  function sendReport(): void {
    clearTimeout(reportTimer)
    reportTimer = undefined
    // As text, so that only a real change is sent, and as a plain copy: a reactive object
    // cannot cross the bridge.
    const current = JSON.stringify(session())
    if (current === lastReport) return
    lastReport = current
    window.endurance.state
      .report(JSON.parse(current) as Session)
      .catch((cause: unknown) => console.error(cause))
  }

  /** Also when the window is hidden: it may be the last thing before the app is killed (IDE-183). */
  function sendReportIfHidden(): void {
    if (isPageHidden()) sendReport()
  }

  function report(): void {
    scope?.run(() => {
      // The first one at once, so that quitting right after loses nothing. Later ones are
      // gathered: the session is only turned into text when one is sent, not for every step of
      // the cursor, and a page that goes away sends what is waiting (IDE-148).
      watch(session, () => {
        reportTimer ??= setTimeout(sendReport, reportDelayMs)
      })
      window.addEventListener('pagehide', sendReport)
      window.addEventListener('visibilitychange', sendReportIfHidden)
      onScopeDispose(() => {
        clearTimeout(reportTimer)
        reportTimer = undefined
        window.removeEventListener('pagehide', sendReport)
        window.removeEventListener('visibilitychange', sendReportIfHidden)
      })
    })
    sendReport()
  }

  /** The saved state, asked for again a few times: a main process that is busy may answer later. */
  async function loadSaved(): Promise<LoadedSession | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await window.endurance.state.load()
      } catch (cause) {
        console.error(cause)
        if (attempt === loadAttempts) return null
        await new Promise((resolve) => setTimeout(resolve, loadRetryMs))
      }
    }
  }

  /**
   * Brings back the open projects with what was in them. Call once. The window is shown in any
   * case; what was saved is only replaced once all of it has been taken over (IDE-148).
   */
  async function start(): Promise<void> {
    if (started) return
    started = true
    try {
      // First: it is what opens the projects of the last run.
      const loaded = await loadSaved()
      await projects.load()
      if (!loaded) {
        notices.value = [message('state.error.load')]
      } else if (projects.error !== null) {
        // Reporting now would send a session without projects over the saved one.
        notices.value = [message('state.error.projects')]
      } else {
        try {
          apply(loaded)
        } catch (cause) {
          console.error(cause)
          notices.value = [message('state.error.apply')]
          return
        }
        // Only now: an earlier report would replace what was saved with an empty window.
        report()
      }
    } catch (cause) {
      console.error(cause)
      notices.value = [message('state.error.apply')]
    } finally {
      ready.value = true
    }
  }

  async function setRestoreOnStart(restore: boolean): Promise<void> {
    const before = restoreOnStart.value
    restoreOnStart.value = restore
    try {
      await window.endurance.state.setRestoreOnStart(restore)
    } catch (cause) {
      console.error(cause)
      restoreOnStart.value = before
      notices.value = [message('state.error.setting')]
    }
  }

  return {
    /** Whether the window can be drawn: the open projects and their tabs are there. */
    ready: computed(() => ready.value),
    restoreOnStart: computed(() => restoreOnStart.value),
    /** What could not be restored or saved; empty if there is nothing to tell. */
    notices: computed(() => notices.value),
    dismissNotice: (): void => {
      notices.value = []
    },
    start,
    setRestoreOnStart,
  }
})
