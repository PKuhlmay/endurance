/** The status of the repositories of the open projects, and what is checked for the commit. */
import { defineStore } from 'pinia'
import { markRaw, onScopeDispose, reactive, watch } from 'vue'
import { isCheckable } from '../../../shared/git'
import type {
  DiscardResult,
  GitChange,
  GitStatus,
  GitStatusUnchanged,
} from '../../../shared/git'
import type { DiscardManyResult } from '../../../shared/git-discard'
import { message } from '../../../shared/i18n'
import { nameOf } from '../git/change-text'
import { show, t } from '../i18n'
import { createProjectStates } from './project-state'
import { refreshOnFocus } from '../while-visible'
import { useProjectsStore } from './projects'

export interface GitProjectState {
  /** Null until the first answer is there. */
  status: GitStatus | null
  /**
   * What the user has unchecked, by path, with the commit that HEAD was at when the change was
   * last listed. Everything else that can be checked is.
   */
  unchecked: Map<string, string | null>
  /** Why the last "Verwerfen" did not happen, in German. */
  error: string | null
  /** A harmless note about an action on the changes, shown as information, not as an error. */
  note: string | null
  /** The status may be different by now. It is read when the project comes to the front. */
  stale: boolean
  /**
   * Counts the reports that a ref changed (IDE-69). A new tag or a fetch leaves the status as it
   * was, so whoever shows refs, like the history, watches this number.
   */
  refsChanged: number
}

/** The reads of one project: one at a time. */
interface Reading {
  done: Promise<void> | null
  /** Something has happened that the read under way may not have seen. */
  again: boolean
}

type Refused = Extract<DiscardResult, { ok: false }>

function discardMessage(result: Refused, name: string): string | null {
  switch (result.reason) {
    case 'cancelled':
      return null
    case 'gone':
      return t('git.discard.gone', { name })
    case 'changed':
      return t('git.discard.changed', { name })
    case 'in-the-way':
      return t('git.discard.inTheWay', { name })
    case 'not-possible':
      return t('git.discard.notPossible', { name })
    case 'busy':
      return t('git.discard.busy')
    case 'failed': {
      const trashed = result.trashed ? ` ${t('git.discard.trashed')}` : ''
      const detail = result.detail ? `\n${show(result.detail)}` : ''
      return `${t('git.discard.failed', { name })}${trashed}${detail}`
    }
  }
}

function discardManyMessage(result: Extract<DiscardManyResult, { ok: false }>, name: string): string | null {
  switch (result.reason) {
    case 'cancelled':
      return null
    case 'nothing':
      return t('git.discard.manyNothing', { name })
    case 'busy':
      return t('git.discard.busy')
    case 'changed':
      return t('git.discard.manyChanged')
    case 'failed': {
      const done = result.discarded > 0 ? `${t('git.discard.manyFailed', { count: result.discarded })}` : ''
      const detail = result.detail ? `\n${show(result.detail)}` : ''
      return `${done || t('git.discard.failed', { name })}${detail}`
    }
  }
}

/**
 * A choice stays as long as the change does. It also stays while the change is gone for a
 * moment, as with a stash or a rebase. It only goes when the change is gone and HEAD is a
 * branch at another commit: then it has most likely been committed, and what comes later is
 * new.
 */
function keepChoices(state: GitProjectState, status: GitStatus): void {
  if (status.kind !== 'repository') return
  const { unchecked } = state
  const listed = new Set<string>()
  for (const { path, originalPath } of status.changes) {
    listed.add(path)
    // A renamed file is the one that the user has unchecked.
    const wasUnchecked = originalPath !== null && unchecked.has(originalPath)
    if (wasUnchecked || unchecked.has(path)) unchecked.set(path, status.head.commit)
  }
  // A cut off list says nothing about what is not in it.
  if (status.head.branch === null || status.total > status.changes.length) return
  for (const [path, commit] of unchecked) {
    if (!listed.has(path) && commit !== status.head.commit) unchecked.delete(path)
  }
}

export const useGitStore = defineStore('git', () => {
  const projects = useProjectsStore()
  const readings = new WeakMap<GitProjectState, Reading>()

  const states = createProjectStates((project) => {
    const state: GitProjectState = reactive({
      status: null,
      unchecked: new Map(),
      error: null,
      note: null,
      stale: false,
      refsChanged: 0,
    })
    // Not through `states`, which does not have this one yet.
    void load(project.id, state)
    return state
  })

  async function fetchStatus(
    projectId: string,
    known: string | null,
  ): Promise<GitStatus | GitStatusUnchanged> {
    try {
      return await window.endurance.git.status(projectId, known)
    } catch (cause) {
      // A project that was closed meanwhile has nothing to read, and nobody waits for it.
      if (states.of(projectId)) console.error(cause)
      return { kind: 'error', detail: message('git.status.unreadable') }
    }
  }

  async function readUntilCurrent(
    projectId: string,
    state: GitProjectState,
    reading: Reading,
  ): Promise<void> {
    do {
      reading.again = false
      state.stale = false
      const held = state.status?.kind === 'repository' ? (state.status.version ?? null) : null
      const status = await fetchStatus(projectId, held)
      // The project may have been closed, or closed and opened again.
      if (states.of(projectId) !== state) return
      // The main process did not send the list again: it is what the state holds.
      if (status.kind === 'unchanged') continue
      keepChoices(state, status)
      // The list of a big repository is only ever replaced, never changed: no need to make
      // every entry of it reactive.
      state.status = markRaw(status)
    } while (reading.again)
  }

  /** Resolves once the state holds the answer to a read that began after this call. */
  function load(projectId: string, state: GitProjectState): Promise<void> {
    let reading = readings.get(state)
    if (!reading) {
      reading = { done: null, again: false }
      readings.set(state, reading)
    }
    if (reading.done) {
      reading.again = true
      return reading.done
    }
    const current = reading
    current.done = readUntilCurrent(projectId, state, current).finally(() => {
      current.done = null
    })
    return current.done
  }

  /** To read; the checks and the notes change through the actions. */
  const stateOf = (projectId: string): Readonly<GitProjectState> | undefined =>
    states.of(projectId)

  /** Reads the status again, for example after something that has changed the repository. */
  function refresh(projectId: string): Promise<void> {
    const state = states.of(projectId)
    return state ? load(projectId, state) : Promise.resolve()
  }

  const stop = window.endurance.git.onChanged(({ projectId, refs }) => {
    const state = states.of(projectId)
    if (!state) return
    if (refs) state.refsChanged++
    // Projects behind are left until they are seen again: git costs time.
    if (projectId === projects.activeId) void load(projectId, state)
    else state.stale = true
  })

  watch(
    () => projects.activeId,
    (id) => {
      if (id !== null && states.of(id)?.stale) void refresh(id)
    },
  )

  // In case a change has gone unnoticed.
  const stopFocus = refreshOnFocus(() =>
    projects.activeId !== null ? refresh(projects.activeId) : undefined,
  )
  onScopeDispose(() => {
    stop()
    stopFocus()
  })

  const changesOf = (projectId: string): GitChange[] => {
    const status = states.of(projectId)?.status
    return status?.kind === 'repository' ? status.changes : []
  }

  const isChecked = (projectId: string, change: GitChange): boolean =>
    isCheckable(change) && states.of(projectId)?.unchecked.has(change.path) === false

  function setChecked(projectId: string, path: string, checked: boolean): void {
    const state = states.of(projectId)
    if (!state || state.status?.kind !== 'repository') return
    if (checked) state.unchecked.delete(path)
    else state.unchecked.set(path, state.status.head.commit)
  }

  function setAllChecked(projectId: string, checked: boolean): void {
    for (const change of changesOf(projectId)) {
      if (isCheckable(change)) setChecked(projectId, change.path, checked)
    }
  }

  /** What goes into the next commit. */
  const checkedChanges = (projectId: string): GitChange[] =>
    changesOf(projectId).filter((change) => isChecked(projectId, change))

  /**
   * "Verwerfen". The main process asks the user. Resolves to whether the file was given back
   * the state of the last commit.
   */
  async function discard(projectId: string, path: string): Promise<boolean> {
    const state = states.of(projectId)
    if (!state) return false
    state.error = null
    let result: DiscardResult
    try {
      result = await window.endurance.git.discard(projectId, path)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null, trashed: false }
    }
    if (states.of(projectId) !== state) return false
    if (result.ok) state.unchecked.delete(path)
    else state.error = discardMessage(result, nameOf(path))
    if (result.ok || result.reason !== 'cancelled') await load(projectId, state)
    return result.ok
  }

  /**
   * "Verwerfen" on a folder: all of the given files, with one question from the main process
   * (IDE-193). Resolves to whether anything was discarded.
   */
  async function discardMany(projectId: string, paths: string[], folder: string): Promise<boolean> {
    const state = states.of(projectId)
    if (!state) return false
    state.error = null
    let result: DiscardManyResult
    try {
      result = await window.endurance.git.discardMany(projectId, paths)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null, discarded: 0 }
    }
    if (states.of(projectId) !== state) return false
    if (result.ok) {
      for (const path of paths) state.unchecked.delete(path)
      if (result.skipped.length > 0) {
        state.error = t('git.discard.manySkipped', { count: result.skipped.length })
      }
    } else {
      state.error = discardManyMessage(result, folder)
    }
    const changedSomething = result.ok || (result.reason === 'failed' && result.discarded > 0)
    if (changedSomething || (!result.ok && result.reason !== 'cancelled')) await load(projectId, state)
    return result.ok
  }

  function dismissError(projectId: string): void {
    const state = states.of(projectId)
    if (state) {
      state.error = null
      state.note = null
    }
  }

  /** What went wrong with an action on the changes, to be shown over the list. */
  function setError(projectId: string, text: string | null): void {
    const state = states.of(projectId)
    if (state) state.error = text
  }

  /** What an action on the changes has to say that is no failure, shown over the list. */
  function setNote(projectId: string, text: string | null): void {
    const state = states.of(projectId)
    if (state) state.note = text
  }

  return {
    discardMany,
    setError,
    setNote,
    stateOf,
    refresh,
    changesOf,
    isChecked,
    setChecked,
    setAllChecked,
    checkedChanges,
    discard,
    dismissError,
  }
})
