/** Push, pull, "Commit und Push" and the quiet fetch (IDE-35). */
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, watch } from 'vue'
import { fetchIntervalMs, type FetchOutcome, type SyncResult } from '../../../shared/git-sync'
import { shortId } from '../git/log-text'
import { failureOf, noticeOf, type SyncAction } from '../git/sync-text'
import { t } from '../i18n'
import { useGitStore } from './git'
import { useGitCommitStore, type CommitFailure } from './git-commit'
import { createProjectStates } from './project-state'
import { everyWhileVisible, refreshOnFocus } from '../while-visible'
import { useProjectsStore } from './projects'

export interface GitSyncState {
  /** What is under way for this project. */
  running: SyncAction | null
  /** Whether it is the second half of "Commit und Push". */
  afterCommit: boolean
  /** Why the last push or pull did not work, in German. */
  failure: CommitFailure | null
  /** After one that worked. */
  notice: string | null
  /** When the last comparison with the server worked (fetch, push or pull); null since the start. */
  lastSyncAt: number | null
  /** The last quiet fetch failed: "behind" may be out of date, and "Synchron" would be a claim. */
  fetchFailed: boolean
}

export const useGitSyncStore = defineStore('git-sync', () => {
  const git = useGitStore()
  const commits = useGitCommitStore()
  const projects = useProjectsStore()

  const states = createProjectStates((): GitSyncState =>
    reactive({
      running: null,
      afterCommit: false,
      failure: null,
      notice: null,
      lastSyncAt: null,
      fetchFailed: false,
    }),
  )

  const stateOf = (projectId: string): Readonly<GitSyncState> | undefined =>
    states.of(projectId)

  /** The branch to push or pull, and whether a counterpart on the server is known. */
  function branchOf(projectId: string): { branch: string; hasUpstream: boolean } | null {
    const status = git.stateOf(projectId)?.status
    if (status?.kind !== 'repository' || status.head.branch === null) return null
    return { branch: status.head.branch, hasUpstream: status.upstream !== null }
  }

  /** Whether a push or pull can start now: on a branch, and nothing else is under way. */
  function canSync(projectId: string): boolean {
    const state = states.of(projectId)
    return (
      state !== undefined &&
      state.running === null &&
      branchOf(projectId) !== null &&
      commits.stateOf(projectId)?.committing !== true
    )
  }

  /** Whether a push would create the branch on the server: it has no counterpart there yet. */
  const createsOnServer = (projectId: string): boolean => branchOf(projectId)?.hasUpstream === false

  /** Pull needs a counterpart on the server to take from. */
  const canPull = (projectId: string): boolean =>
    canSync(projectId) && branchOf(projectId)?.hasUpstream === true

  /**
   * Pulling parks the changes that are not committed, and puts them back. A status that is read
   * in between sees none, and drops the choice of a file that the user had unchecked, for the
   * branch has moved. So what was unchecked before is unchecked again if the file is still
   * changed after it.
   */
  function restoreUnchecked(projectId: string, before: ReadonlySet<string>): void {
    const unchecked = git.stateOf(projectId)?.unchecked
    if (!unchecked) return
    for (const { path } of git.changesOf(projectId)) {
      if (before.has(path) && !unchecked.has(path)) git.setChecked(projectId, path, false)
    }
  }

  /**
   * Runs push or pull for the branch in view. Resolves to the result, or to null if it did not
   * start. With `report` false the result is only returned: "Commit und Push" tells it in the
   * form of the commit.
   */
  async function run(
    projectId: string,
    action: SyncAction,
    report: boolean,
  ): Promise<SyncResult | null> {
    const state = states.of(projectId)
    const target = branchOf(projectId)
    if (!state || !target || !canSync(projectId)) return null
    if (action === 'pull' && !target.hasUpstream) return null
    const unchecked = new Set(git.stateOf(projectId)?.unchecked.keys())
    // A push of a branch the server does not have creates it there and follows it from then on.
    const created = action === 'push' && !target.hasUpstream
    if (report) {
      state.failure = null
      state.notice = null
    }
    state.running = action
    let result: SyncResult
    try {
      result =
        action === 'push'
          ? await window.endurance.git.push(projectId, target.branch, created)
          : await window.endurance.git.pull(projectId, target.branch)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'unavailable' }
    }
    // The project may have been closed, or closed and opened again.
    if (states.of(projectId) !== state) return result
    state.running = null
    if (result.ok) {
      state.lastSyncAt = Date.now()
      state.fetchFailed = false
    }
    if (report) {
      if (result.ok) state.notice = noticeOf(action, result.changed, created)
      else state.failure = failureOf(action, result, target.branch, created)
    }
    await git.refresh(projectId)
    if (action === 'pull') restoreUnchecked(projectId, unchecked)
    return result
  }

  const push = (projectId: string): Promise<SyncResult | null> => run(projectId, 'push', true)
  const pull = (projectId: string): Promise<SyncResult | null> => run(projectId, 'pull', true)

  /** Whether "Commit und Push" can start: a commit is possible, and the branch can be pushed. */
  const canCommitAndPush = (projectId: string): boolean =>
    commits.canCommit(projectId) && canSync(projectId)

  /**
   * "Commit und Push": the commit first, the push only if a commit was made. A push that fails
   * leaves the commit as it is and says so in the form of the commit.
   */
  async function commitAndPush(projectId: string): Promise<void> {
    const state = states.of(projectId)
    const draft = commits.stateOf(projectId)
    if (!state || !draft || !canCommitAndPush(projectId)) return
    state.afterCommit = true
    try {
      if (!(await commits.commit(projectId))) return
      // Whether this push is the one that creates the branch: the status is another one after it.
      const created = branchOf(projectId)?.hasUpstream === false
      const result = await run(projectId, 'push', false)
      if (result === null) return
      if (result.ok) {
        commits.setNotice(
          projectId,
          `${draft.notice ?? t('git.commit.createdPlain')}\n${noticeOf('push', result.changed, created)}`,
        )
        return
      }
      const { text, detail } = failureOf(
        'push',
        result,
        branchOf(projectId)?.branch ?? null,
        created,
      )
      const commit = git.stateOf(projectId)?.status
      const id = commit?.kind === 'repository' ? shortId(commit.head.commit ?? '') : ''
      commits.setFailure(projectId, {
        text:
          id === ''
            ? t('git.sync.pushFailedAfterCommit', { text })
            : t('git.sync.pushFailedAfterCommitId', { id, text }),
        detail,
      })
    } finally {
      state.afterCommit = false
    }
  }

  function dismiss(projectId: string): void {
    const state = states.of(projectId)
    if (!state) return
    state.failure = null
    state.notice = null
  }

  // --- The quiet fetch ----------------------------------------------------------------------

  const lastFetch = new Map<string, number>()
  projects.onDidClose(({ id }) => lastFetch.delete(id))

  /** The project in front, if it is in a repository that has a counterpart on the server. */
  const fetchable = computed(() => {
    const id = projects.activeId
    // Not in a folder that the user does not trust (IDE-130); the main process refuses too.
    return id !== null && !projects.isRestricted(id) && branchOf(id)?.hasUpstream === true
      ? id
      : null
  })

  /** Asks for a fetch that nobody sees: whatever comes of it, nothing is shown. */
  async function fetchQuietly(projectId: string): Promise<void> {
    lastFetch.set(projectId, Date.now())
    let outcome: FetchOutcome
    try {
      outcome = await window.endurance.git.fetch(projectId)
    } catch {
      outcome = 'failed'
    }
    // Quiet by design, but "Synchron" is not said over a fetch that failed (IDE-193): "N zurück"
    // is as old as the last fetch that worked. Skipped says nothing either way.
    const state = states.of(projectId)
    if (!state || outcome === 'skipped') return
    state.fetchFailed = outcome === 'failed'
    if (outcome === 'done') state.lastSyncAt = Date.now()
  }

  /** Stops the push or pull that runs for the project; its own call then ends as cancelled. */
  async function cancel(projectId: string): Promise<void> {
    if (states.of(projectId)?.running == null) return
    try {
      await window.endurance.git.cancelSync(projectId)
    } catch (cause) {
      console.error(cause)
    }
  }

  const isDue = (projectId: string): boolean => {
    const last = lastFetch.get(projectId)
    return last === undefined || Date.now() - last >= fetchIntervalMs
  }

  // Also when a project comes to the front, if its last fetch is some time ago.
  watch(
    fetchable,
    (id) => {
      if (id !== null && isDue(id)) void fetchQuietly(id)
    },
    { immediate: true },
  )
  const fetchIfDue = (): void => {
    const id = fetchable.value
    // Not one that came to the front a moment ago and was fetched then.
    if (id !== null && isDue(id)) void fetchQuietly(id)
  }
  // Not in a hidden window; when it is shown again, a fetch that has become due is made (IDE-181).
  const stopTimer = everyWhileVisible(fetchIfDue, fetchIntervalMs)
  const stopFocus = refreshOnFocus(fetchIfDue)
  onScopeDispose(() => {
    stopTimer()
    stopFocus()
  })

  return {
    stateOf,
    canSync,
    canPull,
    createsOnServer,
    canCommitAndPush,
    push,
    pull,
    commitAndPush,
    dismiss,
    cancel,
  }
})
