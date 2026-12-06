/** The commit form's drafts, one per project, and the commit itself (IDE-34). */
import { defineStore } from 'pinia'
import { reactive, watch } from 'vue'
import {
  composeCommitMessage,
  ticketFromBranch,
  type CommitResult,
  type CommitType,
  type GitActivity,
} from '../../../shared/git-commit'
import { nameOf } from '../git/change-text'
import { useGitStore } from './git'
import { createProjectStates } from './project-state'

export interface CommitFailure {
  /** In German: what happened and what to do. */
  text: string
  /** What git and its hooks said, as it was. */
  detail: string | null
}

export interface GitCommitState {
  type: CommitType
  ticket: string
  message: string
  /** The branch that `ticket` was filled in for. */
  ticketBranch: string | null
  committing: boolean
  failure: CommitFailure | null
  /** After a commit that was made, in German; may have several lines. */
  notice: string | null
}

const activityText: Record<GitActivity, string> = {
  merge:
    'Gerade läuft ein Merge. Dabei lassen sich keine einzelnen Dateien committen. Schließe ihn im Terminal ab (Konflikte lösen, „git add“, dann „git commit“) oder brich ihn mit „git merge --abort“ ab.',
  rebase:
    'Gerade läuft ein Rebase. Führe ihn im Terminal mit „git rebase --continue“ zu Ende oder brich ihn mit „git rebase --abort“ ab.',
  'cherry-pick':
    'Gerade läuft ein Cherry-Pick. Führe ihn im Terminal mit „git cherry-pick --continue“ zu Ende oder brich ihn mit „git cherry-pick --abort“ ab.',
  revert:
    'Gerade läuft ein Revert. Führe ihn im Terminal mit „git revert --continue“ zu Ende oder brich ihn mit „git revert --abort“ ab.',
  am: 'Gerade läuft „git am“. Führe es im Terminal mit „git am --continue“ zu Ende oder brich es mit „git am --abort“ ab.',
}

/** Up to three of them, in quotes. */
const listOf = (paths: string[], label: (path: string) => string = (path) => path): string => {
  const names = paths.slice(0, 3).map((path) => `„${label(path)}“`)
  return paths.length > 3 ? `${names.join(', ')} und ${paths.length - 3} weitere` : names.join(', ')
}

function failureOf(result: Extract<CommitResult, { ok: false }>): CommitFailure {
  const none = { detail: null }
  switch (result.reason) {
    case 'empty-message':
      return { text: 'Schreib zuerst eine Nachricht für den Commit.', ...none }
    case 'nothing-checked':
      return { text: 'Wähle mindestens eine Datei für den Commit aus.', ...none }
    case 'nothing-to-commit':
      return {
        text: 'Die ausgewählten Dateien unterscheiden sich nicht vom letzten Commit. Es wurde nichts committet.',
        ...none,
      }
    case 'conflicts':
      return {
        text: 'Es gibt noch ungelöste Konflikte. Löse sie im Terminal und markiere sie mit „git add“, dann lässt sich committen.',
        ...none,
      }
    case 'head-moved':
      return {
        text: 'Der Zweig hat sich inzwischen geändert. Es wurde nichts committet. Sieh dir den Stand an und committe dann erneut.',
        ...none,
      }
    case 'cancelled':
      return { text: 'Der Commit wurde abgebrochen. Deine Nachricht bleibt erhalten.', ...none }
    case 'unavailable':
      return {
        text: 'Das Repository ist gerade nicht erreichbar. Es wurde nichts committet.',
        ...none,
      }
    case 'in-progress':
      return { text: activityText[result.activity], ...none }
    case 'changed':
      return {
        text: `${listOf(result.paths, nameOf)} ${result.paths.length === 1 ? 'hat' : 'haben'} sich inzwischen geändert. Es wurde nichts committet. Prüfe die Auswahl und committe dann erneut.`,
        ...none,
      }
    case 'locked':
      return {
        text: `Ein anderer Git-Vorgang hält dieses Repository gerade gesperrt. Läuft keiner mehr, lösche die Datei ${result.lockFile} und versuche es erneut.`,
        ...none,
      }
    case 'failed':
      return {
        text: result.detail
          ? 'Der Commit ist nicht zustande gekommen. Deine Nachricht bleibt erhalten.'
          : 'Der Commit ist nicht zustande gekommen, und git hat dazu nichts gesagt. Meist hat ein Hook ihn abgelehnt. Deine Nachricht bleibt erhalten.',
        detail: result.detail,
      }
  }
}

function noticeOf(result: Extract<CommitResult, { ok: true }>): string {
  const lines = [`Commit ${result.commit.slice(0, 7)} erstellt.`]
  if (result.keptOnDisk.length > 0) {
    lines.push(
      `${listOf(result.keptOnDisk)} ${result.keptOnDisk.length === 1 ? 'ist' : 'sind'} jetzt aus dem Repository entfernt, ${result.keptOnDisk.length === 1 ? 'liegt' : 'liegen'} aber weiter im Ordner.`,
    )
  }
  if (result.addedByHooks.length > 0) {
    lines.push(`Ein Hook hat zusätzlich in den Commit genommen: ${listOf(result.addedByHooks)}.`)
  }
  if (result.indexProblem !== null) {
    lines.push(
      `Der Commit ist da, aber der Index konnte nicht nachgezogen werden. Sieh im Terminal nach.\n${result.indexProblem}`,
    )
  }
  return lines.join('\n')
}

export const useGitCommitStore = defineStore('git-commit', () => {
  const git = useGitStore()

  const states = createProjectStates((project) => {
    const state: GitCommitState = reactive({
      type: 'FEATURE',
      ticket: '',
      message: '',
      ticketBranch: null,
      committing: false,
      failure: null,
      notice: null,
    })
    // The ticket follows the branch, and nothing else: what the user types or clears stays until
    // the branch is another one. A detached HEAD (also for a moment, in a rebase) changes
    // nothing.
    watch(
      () => {
        const status = git.stateOf(project.id)?.status
        return status?.kind === 'repository' ? status.head.branch : null
      },
      (branch) => {
        if (branch === null || branch === state.ticketBranch) return
        state.ticketBranch = branch
        state.ticket = ticketFromBranch(branch)
      },
      { immediate: true },
    )
    return state
  })

  const stateOf = (projectId: string): GitCommitState | undefined => states.of(projectId)

  /** Whether the form has all that a commit needs. */
  function canCommit(projectId: string): boolean {
    const state = states.of(projectId)
    return (
      state !== undefined &&
      !state.committing &&
      state.message.trim() !== '' &&
      git.checkedChanges(projectId).length > 0
    )
  }

  function fail(state: GitCommitState, failure: CommitFailure): false {
    state.failure = failure
    return false
  }

  /**
   * Commits the checked files with the draft's message. Resolves to whether a commit was made:
   * this is what "Commit und Push" waits for. Whatever goes wrong, the draft stays.
   */
  async function commit(projectId: string): Promise<boolean> {
    const state = states.of(projectId)
    const status = git.stateOf(projectId)?.status
    if (!state || state.committing || status?.kind !== 'repository') return false
    state.failure = null
    state.notice = null
    if (state.message.trim() === '') return fail(state, failureOf({ ok: false, reason: 'empty-message' }))
    const checked = git.checkedChanges(projectId)
    if (checked.length === 0) return fail(state, failureOf({ ok: false, reason: 'nothing-checked' }))

    const submitted = state.message
    state.committing = true
    let result: CommitResult
    try {
      result = await window.endurance.git.commit({
        projectId,
        message: composeCommitMessage(state.type, state.ticket, submitted),
        // Plain values: the status is reactive, and a proxy cannot cross to the main process.
        head: { branch: status.head.branch, commit: status.head.commit },
        changes: checked.map(({ path, kind, originalPath }) => ({ path, kind, originalPath })),
      })
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null }
    }
    // The project may have been closed, or closed and opened again.
    if (states.of(projectId) !== state) return result.ok
    state.committing = false
    if (result.ok) {
      // Not what was typed while the commit ran.
      if (state.message === submitted) state.message = ''
      state.notice = noticeOf(result)
    } else {
      state.failure = failureOf(result)
    }
    await git.refresh(projectId)
    return result.ok
  }

  function dismiss(projectId: string): void {
    const state = states.of(projectId)
    if (!state) return
    state.failure = null
    state.notice = null
  }

  return { stateOf, canCommit, commit, dismiss }
})
