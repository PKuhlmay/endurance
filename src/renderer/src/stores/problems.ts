/** The problems that the language servers report, per project (IDE-42). */
import { defineStore } from 'pinia'
import { computed, markRaw, reactive, type ComputedRef } from 'vue'
import type { LanguageServerId } from '../../../shared/language'
import { inRootSpelling, isAtOrBelowPath } from '../../../shared/paths'
import {
  applyFilter,
  countProblems,
  mergeReports,
  parseDiagnostics,
  pathOfUri,
  type Counts,
  type FileReport,
  type ProblemFilter,
} from '../problems/problems'
import { useEditorStore } from './editor'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'

export interface ProblemsState {
  /** What the list shows; the count in the status bar is always of everything. */
  filter: ProblemFilter
  /** The last report of each server for each file, under `server\npath`. */
  reports: Map<string, FileReport>
}

const keyOf = (server: LanguageServerId, path: string): string => `${server}\n${path}`

/**
 * What the servers have said about the files of each project. A server only speaks of the
 * files it has open, and the editor opens the one in front: there is no check of the whole
 * project behind this, only what the servers happened to report.
 */
export const useProblemsStore = defineStore('problems', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  /**
   * What each project keeps: the state, and what the list and the count read out of it. These
   * are worked out once for all who ask, and again only when the reports, the tabs or the
   * filter change (IDE-184): merging the reports of 100 files for the list and again for the
   * count at every message of a server was the cost of each diagnostic.
   */
  interface Kept {
    state: ProblemsState
    files: ComputedRef<FileReport[]>
    visible: ComputedRef<FileReport[]>
    counts: ComputedRef<Counts>
  }
  const states = createProjectStates((project): Kept => {
    const state = reactive<ProblemsState>({ filter: 'all', reports: new Map() })
    // A report that the server let go of is only shown while the file has a tab: that is the
    // file the user is working with.
    const files = computed(() => {
      const tabs = new Set(editor.stateOf(project.id)?.openPaths)
      return mergeReports(
        [...state.reports.values()].filter(({ live, path }) => live || tabs.has(path)),
      )
    })
    return {
      state,
      files,
      visible: computed(() => applyFilter(files.value, state.filter)),
      counts: computed(() => countProblems(files.value)),
    }
  })

  /**
   * Takes a `textDocument/publishDiagnostics`. `isOpen`: whether the client has the file open,
   * which is the case for the file in front. A server answers the close of a document with an
   * empty list; that must not wipe out what it said while the file was open, so such a list for
   * a file that is not open keeps the last report, as one that is no longer live.
   */
  function report(
    projectId: string,
    server: LanguageServerId,
    uri: string,
    diagnostics: unknown,
    isOpen: boolean,
  ): void {
    const state = states.of(projectId)?.state
    const root = projects.find(projectId)?.root
    const named = pathOfUri(uri)
    if (!state || root === undefined || named === null || !isAtOrBelowPath(named, root)) return
    // A server may write the drive in another case than the project has it (IDE-117).
    const path = inRootSpelling(root, named)
    const key = keyOf(server, path)
    const problems = parseDiagnostics(diagnostics)
    if (problems.length > 0) {
      state.reports.set(key, markRaw({ path, live: true, problems }))
      return
    }
    const known = state.reports.get(key)
    if (!isOpen && known) {
      if (known.live) state.reports.set(key, markRaw({ ...known, live: false }))
    } else {
      state.reports.delete(key)
    }
  }

  /** Forgets what a server said: its process ended, so none of it is true any more. */
  function clearServer(projectId: string, server: LanguageServerId): void {
    const state = states.of(projectId)?.state
    if (!state) return
    const prefix = keyOf(server, '')
    for (const key of [...state.reports.keys()]) {
      if (key.startsWith(prefix)) state.reports.delete(key)
    }
  }

  /** The files with problems, one entry per file. */
  const filesOf = (projectId: string): FileReport[] => states.of(projectId)?.files.value ?? []

  /** What the list shows: the files, with what the filter lets through. */
  const visibleFilesOf = (projectId: string): FileReport[] =>
    states.of(projectId)?.visible.value ?? []

  const countsOf = (projectId: string): Counts =>
    states.of(projectId)?.counts.value ?? { errors: 0, warnings: 0, infos: 0 }

  function setFilter(projectId: string, filter: ProblemFilter): void {
    const state = states.of(projectId)?.state
    if (state) state.filter = filter
  }

  return {
    stateOf: (projectId: string): Readonly<ProblemsState> | undefined =>
      states.of(projectId)?.state,
    report,
    clearServer,
    filesOf,
    visibleFilesOf,
    countsOf,
    setFilter,
  }
})
