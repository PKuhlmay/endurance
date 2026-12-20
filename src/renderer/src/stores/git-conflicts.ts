/** What is going on in a repository that has conflicts, and the two things to do about it (IDE-193). */
import { defineStore } from 'pinia'
import { reactive, watch } from 'vue'
import type { GitActivity } from '../../../shared/git-commit'
import type { AbortResult, ResolveResult } from '../../../shared/git-conflicts'
import type { LocalizedText } from '../../../shared/i18n'
import { nameOf } from '../git/change-text'
import { show, t } from '../i18n'
import { useGitStore } from './git'
import { createProjectStates } from './project-state'

export interface GitConflictsState {
  /** The merge, rebase, cherry-pick, revert or `am` that is going on; else null. */
  activity: GitActivity | null
  /** An action is under way: not a second one. */
  busy: boolean
}

/** What the activity is called in a sentence of the UI. */
export function activityName(activity: GitActivity): string {
  switch (activity) {
    case 'merge':
      return t('git.main.activity.merge')
    case 'rebase':
      return t('git.main.activity.rebase')
    case 'cherry-pick':
      return t('git.main.activity.cherryPick')
    case 'revert':
      return t('git.main.activity.revert')
    case 'am':
      return t('git.main.activity.am')
  }
}

const detailOf = (result: { detail: LocalizedText | null }): string =>
  result.detail === null ? '' : `\n${show(result.detail)}`

/** Null where there is nothing to tell. */
function resolveMessage(result: Extract<ResolveResult, { ok: false }>, name: string): string | null {
  switch (result.reason) {
    case 'cancelled':
      return null
    case 'gone':
      return t('git.conflicts.gone', { name })
    case 'not-conflicted':
      return t('git.conflicts.notConflicted', { name })
    case 'unavailable':
      return t('git.conflicts.unavailable')
    case 'failed':
      return `${t('git.conflicts.resolveFailed', { name })}${detailOf(result)}`
  }
}

function abortMessage(result: Extract<AbortResult, { ok: false }>): string | null {
  switch (result.reason) {
    case 'cancelled':
      return null
    case 'nothing':
      return t('git.conflicts.nothing')
    case 'unavailable':
      return t('git.conflicts.unavailable')
    case 'changed':
      return t('git.conflicts.changed', { what: activityName(result.activity) })
    case 'failed':
      return `${t('git.conflicts.abortFailed')}${detailOf(result)}`
  }
}

export const useGitConflictsStore = defineStore('git-conflicts', () => {
  const git = useGitStore()

  const states = createProjectStates((project) => {
    const state: GitConflictsState = reactive({ activity: null, busy: false })
    // Read again whenever the status is: a merge or rebase is begun and ended in the terminal as
    // well, and every step of it changes the status.
    watch(
      () => git.stateOf(project.id)?.status,
      () => void read(project.id, state),
      { immediate: true },
    )
    return state
  })

  const stateOf = (projectId: string): Readonly<GitConflictsState> | undefined =>
    states.of(projectId)

  async function read(projectId: string, state: GitConflictsState): Promise<void> {
    let activity: GitActivity | null
    try {
      activity = await window.endurance.git.conflictActivity(projectId)
    } catch (cause) {
      console.error(cause)
      return
    }
    if (states.of(projectId) === state) state.activity = activity
  }

  /** Marks the conflicted file as resolved. Resolves to whether it was. */
  async function markResolved(projectId: string, path: string): Promise<boolean> {
    const state = states.of(projectId)
    if (!state || state.busy) return false
    state.busy = true
    git.setError(projectId, null)
    let result: ResolveResult
    try {
      result = await window.endurance.git.markResolved(projectId, path)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null }
    }
    if (states.of(projectId) !== state) return false
    state.busy = false
    if (!result.ok) git.setError(projectId, resolveMessage(result, nameOf(path)))
    await git.refresh(projectId)
    return result.ok
  }

  /** Ends what is going on, after the main process has asked the user. */
  async function abort(projectId: string): Promise<boolean> {
    const state = states.of(projectId)
    const activity = state?.activity ?? null
    if (!state || state.busy || activity === null) return false
    state.busy = true
    git.setError(projectId, null)
    let result: AbortResult
    try {
      result = await window.endurance.git.abortActivity(projectId, activity)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null }
    }
    if (states.of(projectId) !== state) return false
    state.busy = false
    if (!result.ok) git.setError(projectId, abortMessage(result))
    await git.refresh(projectId)
    await read(projectId, state)
    return result.ok
  }

  return { stateOf, markResolved, abort }
})
