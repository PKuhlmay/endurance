import { realpath, stat } from 'node:fs/promises'
import { message } from '../../shared/i18n'
import { childPath, relativePath } from '../../shared/paths'
import type { Project } from '../../shared/projects'
import {
  stateLimits,
  type LoadedSession,
  type ProjectSession,
  type ProjectView,
  type Session,
  type SessionFile,
} from '../../shared/state'
import type { ProjectRegistry } from '../projects/registry'
import {
  isRelativePath,
  parseBottomShown,
  parseCursor,
  parseFoldedColumns,
  parseFontSizes,
  parsePanes,
  parseScroll,
  type SavedClaude,
  type SavedFile,
  type SavedProject,
  type SavedState,
  type SavedView,
  type SavedWindow,
  type StateFile,
} from './file'

/** A save waits for this much quiet. */
export const saveDelayMs = 500
/** And happens at the latest this long after the first change, however busy it stays. */
export const maxSaveDelayMs = 2000

/** The owner of the Claude sessions, which are kept with their projects. */
export interface ClaudeSessionSource {
  /** What is to be saved with an open project; undefined without a session. */
  savedOf(projectId: string): SavedClaude | undefined
  /** A project of the last run is open again: these were its sessions. */
  restore(projectId: string, saved: SavedClaude): void
}

export interface SessionStore {
  /**
   * Takes the Claude sessions along from now on. To call before anything is restored. Returns
   * how to tell that they have changed; `atOnce` has that written without the usual wait.
   */
  keepClaudeSessions(source: ClaudeSessionSource): (atOnce?: boolean) => void
  /** The window of the last run, if it is to be restored. */
  readonly restoredWindow: SavedWindow | null
  setWindow(window: SavedWindow): void
  load(): Promise<LoadedSession>
  report(session: Session): void
  setRestoreOnStart(restore: boolean): void
  /** Whether the next start reopens the projects of this run, and with them their sessions. */
  restoresOnStart(): boolean
  /** What the project showed in the last run or before it was closed; null if not known. */
  viewOf(projectId: string): ProjectView | null
  /** Writes now what is waiting. For closing the window and quitting. */
  flush(): void
}

/** What a project keeps of its editor. */
type Tabs = Pick<SavedProject, 'files' | 'activeFile' | 'view'>

const noTabs = (): Tabs => ({ files: [], activeFile: null })

/**
 * The item at `index` if `isKept` says so, else the next one to the right that is, else the
 * closest one to the left. That is also where a closed tab hands over to.
 */
function nearest<T>(items: readonly T[], index: number, isKept: (item: T) => boolean): T | null {
  if (index < 0) return null
  return items.slice(index).find(isKept) ?? items.slice(0, index).findLast(isKept) ?? null
}

/** The path below the root, or null for anything else. A comparison of spellings only. */
function relativeTo(root: string, path: string): string | null {
  const rest = relativePath(root, path)
  return isRelativePath(rest) ? rest : null
}

/** The reported view as it is saved: only folders below the project, as many as are kept. */
function viewFrom(root: string, reported: ProjectView): SavedView {
  const folders = new Set<string>()
  for (const folder of reported.folders) {
    const path = relativeTo(root, folder)
    if (path !== null && folders.size < stateLimits.folders) folders.add(path)
  }
  return { folders: [...folders], leftView: reported.leftView }
}

/** What of the reported tabs belongs to the project, as it is saved. */
function tabsFrom(project: Project, reported: ProjectSession, before: SavedView | undefined): Tabs {
  // A project whose view the UI has not built yet reports none: what is known stays.
  const view = reported.view ? viewFrom(project.root, reported.view) : before
  const files = new Map<string, SavedFile>()
  for (const file of reported.files) {
    const path = relativeTo(project.root, file.path)
    if (path === null || files.has(path) || files.size >= stateLimits.files) continue
    files.set(path, {
      path,
      cursor: parseCursor(file.cursor),
      scroll: parseScroll(file.scroll),
      ...(file.rendered === true ? { rendered: true as const } : {}),
    })
  }
  const active =
    reported.activeFile === null ? null : relativeTo(project.root, reported.activeFile)
  return {
    files: [...files.values()],
    activeFile: active !== null && files.has(active) ? active : null,
    ...(view ? { view } : {}),
  }
}

/**
 * What of the state of this run the UI and the file get. The main process holds it, and is
 * the only one to write the file. Which folders are in it comes from the registry alone: the
 * UI adds tabs and positions to open projects, but can never name a folder.
 */
export function createSessionStore(file: StateFile, projects: ProjectRegistry): SessionStore {
  const saved = file.initial
  let restoreOnStart = saved.restoreOnStart
  const restoredWindow = restoreOnStart ? saved.window : null
  let window = restoredWindow
  let panes = restoreOnStart ? saved.panes : null
  let bottomShown = restoreOnStart ? saved.bottomShown : undefined
  let foldedColumns = restoreOnStart ? saved.foldedColumns : undefined
  // A setting, like the zoom: it does not depend on whether the projects come back (IDE-175).
  let fonts = saved.fonts
  let activeId: string | null = null
  /** By project id. */
  const tabs = new Map<string, Tabs>()
  /** The tab order of the UI, by project id. */
  let order: readonly string[] = []
  /** The projects in the parked group, by id (IDE-127). */
  let parked: ReadonlySet<string> = new Set()
  let claudeSessions: ClaudeSessionSource | undefined
  /** The notices are told once; a reloaded page must not show them again. */
  let noticesGiven = false

  /** The open projects, in tab order; ones that the UI has not named yet come last. */
  function openProjects(): Project[] {
    const rank = (project: Project): number => {
      const index = order.indexOf(project.id)
      return index < 0 ? order.length : index
    }
    return projects.list().sort((a, b) => rank(a) - rank(b))
  }

  // --- Saving ---------------------------------------------------------------------------

  /** Nothing is written before the last run is restored, or its projects would be lost. */
  let ready = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadline: number | undefined

  function snapshot(): SavedState {
    // The same limit as when reading: more would be copied aside and reported at every start.
    const open = openProjects().slice(0, stateLimits.projects)
    return {
      restoreOnStart,
      window,
      panes,
      ...(bottomShown ? { bottomShown } : {}),
      ...(foldedColumns ? { foldedColumns } : {}),
      ...(fonts ? { fonts } : {}),
      activeProject: open.find((each) => each.id === activeId)?.root ?? null,
      projects: open.map(({ id, root }) => {
        const claude = claudeSessions?.savedOf(id)
        return {
          root,
          ...(tabs.get(id) ?? noTabs()),
          ...(parked.has(id) ? { parked: true as const } : {}),
          ...(claude ? { claude } : {}),
        }
      }),
    }
  }

  function flush(): void {
    clearTimeout(timer)
    deadline = undefined
    if (ready) file.write(snapshot())
  }

  function scheduleSave(): void {
    if (!ready) return
    const now = Date.now()
    deadline ??= now + maxSaveDelayMs
    clearTimeout(timer)
    timer = setTimeout(flush, Math.max(0, Math.min(saveDelayMs, deadline - now)))
  }

  /**
   * What a project showed when it was closed in this run, by root, oldest first. It is shown
   * again when the folder is opened again (IDE-196). Not saved: a restart brings back open
   * projects only.
   */
  const closedViews = new Map<string, SavedView>()

  projects.onDidOpen((project) => {
    const view = closedViews.get(project.root)
    if (view && !tabs.has(project.id)) tabs.set(project.id, { ...noTabs(), view })
    scheduleSave()
  })
  projects.onDidClose(({ id, root }) => {
    const view = tabs.get(id)?.view
    if (view) {
      closedViews.delete(root)
      closedViews.set(root, view)
      for (const oldest of closedViews.keys()) {
        if (closedViews.size <= stateLimits.closedProjects) break
        closedViews.delete(oldest)
      }
    }
    tabs.delete(id)
    // Opened again, it is a new tab at the end.
    order = order.filter((each) => each !== id)
    parked = new Set([...parked].filter((each) => each !== id))
    scheduleSave()
  })

  // --- Restoring ------------------------------------------------------------------------

  /**
   * Opens a folder of the last run. Not with `projects.open`, which would follow a link that
   * has taken the folder's place and grant access to wherever that leads.
   */
  async function reopen(root: string): Promise<Project | null> {
    try {
      if ((await realpath(root)) !== root) return null
      projects.allow(root)
      return await projects.openAllowed(root)
    } catch (error) {
      console.error(error)
      return null
    }
  }

  /** Resolves to the folders that could not be opened. */
  async function restoreProjects(): Promise<string[]> {
    if (!restoreOnStart) return []
    const reopened = new Map<string, Project>()
    const wasParked = new Set<string>()
    // One after the other: the order of opening is the order of the tabs.
    for (const each of saved.projects) {
      const project = await reopen(each.root)
      if (!project) continue
      reopened.set(each.root, project)
      tabs.set(project.id, {
        files: each.files,
        activeFile: each.activeFile,
        ...(each.view ? { view: each.view } : {}),
      })
      if (each.parked) wasParked.add(project.id)
      // Before anything is saved again, or the sessions would be lost.
      if (each.claude) claudeSessions?.restore(project.id, each.claude)
    }
    order = [...reopened.values()].map((project) => project.id)
    parked = wasParked
    const wasActive = saved.projects.findIndex((each) => each.root === saved.activeProject)
    const active = nearest(saved.projects, wasActive, (each) => reopened.has(each.root))
    activeId = active ? (reopened.get(active.root)?.id ?? null) : null
    return saved.projects.map((each) => each.root).filter((root) => !reopened.has(root))
  }

  let restoring: Promise<string[]> | undefined
  function restore(): Promise<string[]> {
    // Only after it has worked: otherwise what was saved stays as it is.
    restoring ??= restoreProjects().then(
      (skipped) => {
        ready = true
        scheduleSave()
        return skipped
      },
      (error: unknown) => {
        // Not kept: the next try may work, and nothing is written until one has.
        restoring = undefined
        throw error
      },
    )
    return restoring
  }

  /** Whether the tab can be shown again: a file that is still there, inside the project. */
  async function isThere(projectId: string, path: string): Promise<boolean> {
    try {
      return (await stat(await projects.resolvePath(projectId, path))).isFile()
    } catch {
      return false
    }
  }

  async function sessionOf({ id, root }: Project): Promise<ProjectSession> {
    const { files, activeFile } = tabs.get(id) ?? noTabs()
    const found = await Promise.all(files.map((each) => isThere(id, childPath(root, each.path))))
    const there = new Set(files.filter((_, index) => found[index]))
    const wasActive = files.findIndex((each) => each.path === activeFile)
    const active = nearest(files, wasActive, (each) => there.has(each))
    const absolute = (each: SavedFile): SessionFile => ({ ...each, path: childPath(root, each.path) })
    return {
      projectId: id,
      files: [...there].map(absolute),
      activeFile: active ? childPath(root, active.path) : null,
      ...(parked.has(id) ? { parked: true as const } : {}),
    }
  }

  return {
    restoredWindow,
    flush,

    keepClaudeSessions(source) {
      claudeSessions = source
      return (atOnce) => (atOnce ? flush() : scheduleSave())
    },

    setWindow(next) {
      window = next
      scheduleSave()
    },

    async load() {
      const skipped = await restore()
      const open = openProjects()
      const notices = [
        file.notice,
        skipped.length > 0
          ? message('state.main.notRestored', { folders: skipped.join(', ') })
          : null,
      ]
      const told = noticesGiven ? [] : notices.filter((notice) => notice !== null)
      noticesGiven = true
      return {
        restoreOnStart,
        activeProjectId: open.some((each) => each.id === activeId) ? activeId : null,
        projects: await Promise.all(open.map(sessionOf)),
        panes,
        ...(bottomShown ? { bottomShown } : {}),
        ...(foldedColumns ? { foldedColumns } : {}),
        ...(fonts ? { fonts } : {}),
        notices: told,
      }
    },

    report(session) {
      const open = new Map(projects.list().map((project) => [project.id, project]))
      for (const reported of session.projects) {
        const project = open.get(reported.projectId)
        if (project) tabs.set(project.id, tabsFrom(project, reported, tabs.get(project.id)?.view))
      }
      order = session.projects.map((each) => each.projectId).filter((id) => open.has(id))
      parked = new Set(
        session.projects
          .filter((each) => each.parked === true && open.has(each.projectId))
          .map((each) => each.projectId),
      )
      activeId = session.activeProjectId
      panes = parsePanes(session.panes) ?? panes
      bottomShown = parseBottomShown(session.bottomShown) ?? bottomShown
      foldedColumns = parseFoldedColumns(session.foldedColumns) ?? foldedColumns
      fonts = parseFontSizes(session.fonts) ?? fonts
      scheduleSave()
    },

    setRestoreOnStart(next) {
      restoreOnStart = next
      flush()
    },

    restoresOnStart: () => restoreOnStart,

    viewOf(projectId) {
      const root = projects.list().find((each) => each.id === projectId)?.root
      const view = root === undefined ? undefined : tabs.get(projectId)?.view
      if (root === undefined || !view) return null
      return { folders: view.folders.map((path) => childPath(root, path)), leftView: view.leftView }
    },
  }
}
