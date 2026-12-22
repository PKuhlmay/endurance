/**
 * The side-by-side view of a change (IDE-33). Each comparison has a tab in the editor area of
 * its project. While one is in front, no file is (see `coverFiles` of the editor store). The
 * one in front is read again whenever what it shows may have changed; the others hold no text
 * (IDE-185) and are read when they are seen again.
 */
import { defineStore } from 'pinia'
import { onScopeDispose, shallowReactive, watch } from 'vue'
import {
  maxDiffBytes,
  maxDiffLines,
  type DiffRequest,
  type DiffResult,
} from '../../../shared/git-diff'
import { message } from '../../../shared/i18n'
import { useEditorStore } from './editor'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'
import { neighbourAfterClose } from './tab-set'

export interface DiffTab {
  /** One tab per file, and per commit of it. */
  readonly key: string
  /** Replaced when the change is asked for again. */
  request: DiffRequest
  /** Null until the answer is there, and again once the tab is not seen. Only replaced by a different one. */
  result: DiffResult | null
  /** Where the view of the two sides was scrolled to. */
  scrollTop: number
}

interface ProjectDiffs {
  tabs: DiffTab[]
  /** The comparison to show while no file is in front. */
  currentKey: string | null
}

/** The reads of one tab: one at a time. */
interface Reading {
  /** Something has happened that the read under way may not have seen. */
  again: boolean
}

// The word cannot be a commit id, so the three kinds never share a tab.
const keyOf = (request: DiffRequest): string =>
  JSON.stringify([
    request.kind === 'commit' ? request.commit : request.kind === 'unsaved' ? 'unsaved' : null,
    request.path,
  ])

const countLines = (text: string): number => text.split('\n').length

/** A side that the comparison would refuse, by the same limits as the main process (`textOf`). */
const isTooLarge = (text: string): boolean =>
  text.length > maxDiffBytes || countLines(text) > maxDiffLines

/**
 * Whether two answers say the same. The texts are compared as they are: turning a large file
 * into JSON and back, for each report of the repository, was the cost of the check before.
 */
export function isSameResult(a: DiffResult | null, b: DiffResult | null): boolean {
  if (a === null || b === null) return a === b
  if (a.kind === 'compared' && b.kind === 'compared') {
    return (
      a.before === b.before &&
      a.after === b.after &&
      a.onDisk === b.onDisk &&
      JSON.stringify(a.notes) === JSON.stringify(b.notes)
    )
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * What a commit changed in a file does not change. Once it is read, a report of the repository
 * or the focus of the window is no reason to read it again; a failed read is tried again.
 */
const isFinal = (tab: DiffTab): boolean =>
  tab.request.kind === 'commit' && tab.result !== null && tab.result.kind !== 'failed'

export const useGitDiffStore = defineStore('git-diff', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const readings = new WeakMap<DiffTab, Reading>()

  const states = createProjectStates(() =>
    shallowReactive<ProjectDiffs>({ tabs: shallowReactive<DiffTab[]>([]), currentKey: null }),
  )

  const tabsOf = (projectId: string): readonly DiffTab[] => states.of(projectId)?.tabs ?? []

  /** The comparison that is in front in the editor area of the project, if one is. */
  function frontOf(projectId: string): DiffTab | undefined {
    const state = states.of(projectId)
    if (!state || editor.stateOf(projectId)?.activePath !== null) return undefined
    return state.tabs.find((tab) => tab.key === state.currentKey)
  }

  /**
   * The file as it is on disk now against the text in the editor (IDE-192). It asks the editor
   * for the file, not git, so it works in a folder that is no repository too.
   */
  async function readUnsaved(projectId: string, path: string): Promise<DiffResult> {
    const file = await window.endurance.editor.read(projectId, path)
    if (file.kind === 'refused') {
      return { kind: 'refused', reason: file.reason, notes: [], onDisk: true }
    }
    const buffer = editor.bufferOf(projectId, path)
    const mine = buffer && editor.fileTextOf(buffer)?.text
    const onDisk = file.kind === 'text'
    if (mine === undefined) {
      return { kind: 'failed', detail: message('git.diff.unsavedClosed'), onDisk }
    }
    const before = file.kind === 'text' ? file.text : null
    if (isTooLarge(mine) || (before !== null && isTooLarge(before))) {
      return { kind: 'refused', reason: 'too-large', notes: [], onDisk }
    }
    return { kind: 'compared', before, after: mine, notes: [], onDisk }
  }

  async function fetchResult(request: DiffRequest): Promise<DiffResult> {
    try {
      if (request.kind === 'unsaved') return await readUnsaved(request.projectId, request.path)
      return await window.endurance.git.readDiff(request)
    } catch (cause) {
      console.error(cause)
      return { kind: 'failed', detail: message('git.diff.unreadable'), onDisk: false }
    }
  }

  async function load(tab: DiffTab): Promise<void> {
    const underWay = readings.get(tab)
    if (underWay) {
      underWay.again = true
      return
    }
    const reading: Reading = { again: false }
    readings.set(tab, reading)
    do {
      reading.again = false
      const result = await fetchResult(tab.request)
      // An answer for a tab that went behind meanwhile is dropped (IDE-185).
      if (seen() !== tab) break
      // The same answer keeps the same object, so that the view is left as it is.
      if (!isSameResult(result, tab.result)) tab.result = result
    } while (reading.again)
    readings.delete(tab)
  }

  /** Puts a tab of a comparison in front. */
  function show(projectId: string, key: string): void {
    const state = states.of(projectId)
    if (!state || !state.tabs.some((tab) => tab.key === key)) return
    state.currentKey = key
    editor.coverFiles(projectId)
  }

  /**
   * Shows the change as a tab in the editor area of its project. A click on a changed file
   * calls this, and so does the history (IDE-37). It does not move the focus. Ignored for a
   * project that is not open.
   */
  function openDiff(request: DiffRequest): void {
    const state = states.of(request.projectId)
    if (!state) return
    const key = keyOf(request)
    const existing = state.tabs.find((tab) => tab.key === key)
    const wasInFront = existing !== undefined && frontOf(request.projectId) === existing
    // A plain copy: what is reactive cannot be sent to the main process.
    if (existing) existing.request = { ...request }
    else {
      state.tabs.push(
        shallowReactive<DiffTab>({ key, request: { ...request }, result: null, scrollTop: 0 }),
      )
    }
    show(request.projectId, key)
    // One that comes to the front is read anyway, see below.
    if (wasInFront && seen() === existing) void load(existing)
  }

  function close(projectId: string, key: string): void {
    const state = states.of(projectId)
    const index = state?.tabs.findIndex((tab) => tab.key === key) ?? -1
    if (!state || index < 0) return
    state.tabs.splice(index, 1)
    if (state.currentKey !== key) return
    // The right neighbour, after the last one the left one, and then the file of before.
    state.currentKey = neighbourAfterClose(state.tabs, index)?.key ?? null
    if (state.currentKey === null) editor.uncoverFiles(projectId)
  }

  const stopCovering = editor.onCloseCovering((projectId) => {
    const tab = frontOf(projectId)
    if (tab) close(projectId, tab.key)
  })

  /** The comparison that the user sees. */
  const seen = (): DiffTab | undefined =>
    projects.activeId === null ? undefined : frontOf(projects.activeId)

  const readSeen = (): void => {
    const tab = seen()
    if (tab) void load(tab)
  }
  /** For what may have changed behind the window's back: a comparison of a commit has not. */
  const readSeenAfterChange = (): void => {
    const tab = seen()
    if (tab && !isFinal(tab)) void load(tab)
  }

  // The texts are held only while the tab is seen (IDE-185). Without a result the view says
  // "loading" until the read that comes with the next showing is there; `scrollTop` stays.
  watch(seen, (now, before) => {
    if (before && before !== now) before.result = null
    readSeen()
  })

  // The git domain watches the project's files, the index and HEAD.
  const stop = window.endurance.git.onChanged(({ projectId }) => {
    if (projectId === projects.activeId) readSeenAfterChange()
  })
  // In case a change has gone unnoticed.
  window.addEventListener('focus', readSeenAfterChange)
  onScopeDispose(() => {
    stop()
    stopCovering()
    window.removeEventListener('focus', readSeenAfterChange)
  })

  return { openDiff, tabsOf, frontOf, show, close }
})
