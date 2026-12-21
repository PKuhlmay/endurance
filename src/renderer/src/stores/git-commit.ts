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
import type { LocalizedText } from '../../../shared/i18n'
import { nameOf } from '../git/change-text'
import { shortId } from '../git/log-text'
import { show, t } from '../i18n'
import { useGitStore } from './git'
import { createProjectStates } from './project-state'

export interface CommitFailure {
  /** In German: what happened and what to do. */
  text: string
  /** What git and its hooks said, as it was. */
  detail: LocalizedText | null
}

export interface GitCommitState {
  /** Whether the message gets `[TYPE] TICKET - ` in front; the main process remembers it. */
  template: boolean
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

function activityText(activity: GitActivity): string {
  switch (activity) {
    case 'merge':
      return t('git.commit.activity.merge')
    case 'rebase':
      return t('git.commit.activity.rebase')
    case 'cherry-pick':
      return t('git.commit.activity.cherryPick')
    case 'revert':
      return t('git.commit.activity.revert')
    case 'am':
      return t('git.commit.activity.am')
  }
}

/** Up to three of them, in quotes. */
const listOf = (paths: string[], label: (path: string) => string = (path) => path): string => {
  const names = paths.slice(0, 3).map((path) => t('git.quoted', { text: label(path) }))
  const list = names.join(', ')
  return paths.length > 3 ? t('git.andMore', { list, count: paths.length - 3 }) : list
}

function failureOf(result: Extract<CommitResult, { ok: false }>): CommitFailure {
  const none = { detail: null }
  switch (result.reason) {
    case 'empty-message':
      return { text: t('git.commit.emptyMessage'), ...none }
    case 'nothing-checked':
      return { text: t('git.commit.nothingChecked'), ...none }
    case 'nothing-to-commit':
      return { text: t('git.commit.nothingToCommit'), ...none }
    case 'conflicts':
      return { text: t('git.commit.conflicts'), ...none }
    case 'head-moved':
      return { text: t('git.commit.headMoved'), ...none }
    case 'cancelled':
      return { text: t('git.commit.cancelled'), ...none }
    case 'unavailable':
      return { text: t('git.commit.unavailable'), ...none }
    case 'in-progress':
      return { text: activityText(result.activity), ...none }
    case 'changed':
      return {
        text: t('git.commit.changed', { list: listOf(result.paths, nameOf), count: result.paths.length }),
        ...none,
      }
    case 'locked':
      return { text: t('git.commit.locked', { file: result.lockFile }), ...none }
    case 'failed':
      return {
        text: result.detail ? t('git.commit.failed') : t('git.commit.failedSilent'),
        detail: result.detail,
      }
  }
}

function noticeOf(result: Extract<CommitResult, { ok: true }>): string {
  const lines = [t('git.commit.created', { id: shortId(result.commit) })]
  if (result.keptOnDisk.length > 0) {
    lines.push(
      t('git.commit.keptOnDisk', {
        list: listOf(result.keptOnDisk),
        count: result.keptOnDisk.length,
      }),
    )
  }
  if (result.partlyStaged.length > 0) {
    lines.push(
      t('git.commit.partlyStaged', {
        list: listOf(result.partlyStaged, nameOf),
        count: result.partlyStaged.length,
      }),
    )
  }
  if (result.addedByHooks.length > 0) {
    lines.push(t('git.commit.addedByHooks', { list: listOf(result.addedByHooks) }))
  }
  if (result.indexProblem !== null) {
    lines.push(t('git.commit.indexProblem', { problem: show(result.indexProblem) }))
  }
  return lines.join('\n')
}

export const useGitCommitStore = defineStore('git-commit', () => {
  const git = useGitStore()
  /** The projects whose choice was made in this session, before the stored one arrived. */
  const templateTouched = new Set<string>()

  const states = createProjectStates((project) => {
    const state: GitCommitState = reactive({
      template: false,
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
    // What the main process has kept for the folder; a choice made meanwhile is not undone.
    void window.endurance.git
      .commitTemplate(project.id)
      .then((on) => {
        if (!templateTouched.has(project.id)) state.template = on
      })
      .catch((cause: unknown) => console.error(cause))
    return state
  })

  /** Turns the template on or off for the project's folder, and keeps it there. */
  function setTemplate(projectId: string, on: boolean): void {
    const state = states.of(projectId)
    if (!state) return
    templateTouched.add(projectId)
    state.template = on
    void window.endurance.git.setCommitTemplate(projectId, on).catch((cause: unknown) => {
      console.error(cause)
    })
  }

  /** The draft of a project, to read; what the user types and what is told goes through actions. */
  const stateOf = (projectId: string): Readonly<GitCommitState> | undefined =>
    states.of(projectId)

  function setType(projectId: string, type: CommitType): void {
    const state = states.of(projectId)
    if (state) state.type = type
  }

  function setTicket(projectId: string, ticket: string): void {
    const state = states.of(projectId)
    if (state) state.ticket = ticket
  }

  function setMessage(projectId: string, message: string): void {
    const state = states.of(projectId)
    if (state) state.message = message
  }

  /** What is told below the form, after a commit; for the push that follows it (git-sync). */
  function setNotice(projectId: string, notice: string | null): void {
    const state = states.of(projectId)
    if (state) state.notice = notice
  }

  /** What went wrong below the form; for the push that follows a commit (git-sync). */
  function setFailure(projectId: string, failure: CommitFailure | null): void {
    const state = states.of(projectId)
    if (state) state.failure = failure
  }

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
        message: composeCommitMessage(state.template, state.type, state.ticket, submitted),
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

  return {
    stateOf,
    canCommit,
    commit,
    dismiss,
    setTemplate,
    setType,
    setTicket,
    setMessage,
    setNotice,
    setFailure,
  }
})
