/**
 * The history of the branch of each open project (IDE-37): the commits read so far, the one the
 * user chose, and its files. Only the first page is read at first, and more when the list is
 * scrolled to its end. It is read again whenever the status says that HEAD or the upstream
 * moved (a commit, a push, a pull, a branch switch), or that a ref changed (a tag, a fetch),
 * over as many commits as were loaded, so that the list stays where it was.
 */
import { defineStore } from 'pinia'
import { nextTick, shallowReactive, watch } from 'vue'
import {
  logPageSize,
  maxLogCount,
  type CommitResult,
  type LogCommit,
  type LogRef,
  type LogRequest,
  type LogResult,
} from '../../../shared/git-log'
import type { LogInfo } from '../git/log-text'
import { message, type LocalizedText } from '../../../shared/i18n'
import { createProjectStates } from './project-state'
import { useGitStore, type GitProjectState } from './git'
import { useLayoutStore } from './layout'
import { useProjectsStore } from './projects'

export type LogView =
  /** Nothing has been read yet, or the repository is not one that has a history. */
  | { kind: 'loading' }
  | { kind: 'empty'; branch: string | null }
  | { kind: 'commits'; info: LogInfo; hasMore: boolean }
  /** `detail` is what git said, or a text of our own. */
  | { kind: 'failed'; detail: LocalizedText }

export interface LogDetail {
  /** The full id of the chosen commit. */
  commit: string
  /** Null until the answer is there. */
  result: CommitResult | null
}

export interface GitLogProjectState {
  view: LogView
  /** Newest first, as far as they have been read. Replaced as a whole. */
  commits: readonly LogCommit[]
  /** More commits are being read. */
  loadingMore: boolean
  /** Why the last attempt to read more failed. */
  moreError: LocalizedText | null
  /** The chosen commit, which may be further down than what has been read. */
  detail: LogDetail | null
  /** Where the list was scrolled to. */
  scrollTop: number
  /** The history may be different by now. It is read when the project comes to the front. */
  stale: boolean
  /** The list is to scroll to this commit, which is chosen. A new `seq` asks again (IDE-84). */
  scrollTo: { commit: string; seq: number } | null
}

/** What runs for one project: one read at a time, in the order they were asked for. */
interface Queue {
  tail: Promise<void>
  /** A read of the first page that has been asked for and not yet started. */
  refreshing: Promise<void> | null
}


/**
 * What of the status decides whether the history is different: "pending" before the status is
 * known, "none" where there is no repository to read, otherwise HEAD and the upstream, and the
 * count of reports that a ref changed: a new tag or a fetch moves neither (IDE-69).
 */
function signatureOf(state: GitProjectState | undefined): string {
  const current = state?.status
  if (!state || !current) return 'pending'
  if (current.kind !== 'repository') return 'none'
  const { head, upstream } = current
  return JSON.stringify([
    head.branch,
    head.commit,
    upstream?.name ?? null,
    upstream?.ahead ?? null,
    upstream?.behind ?? null,
    state.refsChanged,
  ])
}

const sameRefs = (a: readonly LogRef[], b: readonly LogRef[]): boolean =>
  a.length === b.length &&
  a.every((ref, i) => ref.kind === b[i]?.kind && ref.name === b[i]?.name && ref.head === b[i]?.head)

const sameCommits = (a: readonly LogCommit[], b: readonly LogCommit[]): boolean =>
  a.length === b.length &&
  a.every(
    (commit, i) =>
      commit.id === b[i]?.id &&
      commit.unpushed === b[i]?.unpushed &&
      sameRefs(commit.refs, b[i]?.refs ?? []),
  )

/**
 * A step of the queue that is logged if it throws: a rejected tail would skip every read behind
 * it, and the list would stay as it is for good (IDE-151).
 */
const guarded = (step: () => Promise<void>) => async (): Promise<void> => {
  try {
    await step()
  } catch (cause) {
    console.error(cause)
  }
}

export const useGitLogStore = defineStore('git-log', () => {
  const projects = useProjectsStore()
  const git = useGitStore()
  const layout = useLayoutStore()
  const queues = new WeakMap<GitLogProjectState, Queue>()

  const states = createProjectStates((project) => {
    const state = shallowReactive<GitLogProjectState>({
      view: { kind: 'loading' },
      commits: [],
      loadingMore: false,
      moreError: null,
      detail: null,
      scrollTop: 0,
      stale: false,
      scrollTo: null,
    })
    // Not through `states`, which does not have this one yet.
    watch(
      () => signatureOf(git.stateOf(project.id)),
      (signature) => {
        if (signature === 'pending') return
        // No repository, or none that can be read: there is no history to keep.
        if (signature === 'none') forget(state)
        else if (projects.activeId === project.id) void refreshState(project.id, state)
        else state.stale = true
      },
      { immediate: true },
    )
    return state
  })

  const stateOf = (projectId: string): Readonly<GitLogProjectState> | undefined =>
    states.of(projectId)

  async function fetchLog(request: LogRequest): Promise<LogResult> {
    try {
      return await window.endurance.git.readLog(request)
    } catch (cause) {
      console.error(cause)
      return { kind: 'failed', detail: message('git.log.unreadable') }
    }
  }

  function queueOf(state: GitLogProjectState): Queue {
    let queue = queues.get(state)
    if (!queue) {
      queue = { tail: Promise.resolve(), refreshing: null }
      queues.set(state, queue)
    }
    return queue
  }

  function forget(state: GitLogProjectState): void {
    state.view = { kind: 'loading' }
    state.commits = []
    state.detail = null
    state.moreError = null
    state.scrollTop = 0
  }

  /** Whether the commit is among the new ones, so that a chosen one is still where it was. */
  function keepsDetail(state: GitLogProjectState, commits: readonly LogCommit[], hasMore: boolean): boolean {
    const chosen = state.detail?.commit
    // With more to read, a commit that is not listed may only be further down.
    return chosen === undefined || hasMore || commits.some((commit) => commit.id === chosen)
  }

  function apply(state: GitLogProjectState, result: LogResult): void {
    state.moreError = null
    if (result.kind === 'commits') {
      const { commits, hasMore } = result
      const info: LogInfo = {
        head: result.head,
        branch: result.branch,
        upstream: result.upstream,
        marked: result.marked,
        ahead: result.ahead,
      }
      if (!keepsDetail(state, commits, hasMore)) state.detail = null
      // The same commits keep the same array, so that the list is left as it is.
      if (!sameCommits(state.commits, commits)) state.commits = commits
      state.view = { kind: 'commits', info, hasMore }
    } else if (result.kind === 'empty') {
      state.commits = []
      state.detail = null
      state.view = result
    } else if (result.kind === 'failed') {
      state.view = result
    } else {
      forget(state)
    }
  }

  async function readFirstPage(projectId: string, state: GitLogProjectState): Promise<void> {
    // As many as the user has read, so that nothing they scrolled to is lost.
    const count = Math.min(Math.max(state.commits.length, logPageSize), maxLogCount)
    const result = await fetchLog({ projectId, head: null, skip: 0, count })
    // The project may have been closed, or closed and opened again.
    if (states.of(projectId) !== state) return
    state.stale = false
    apply(state, result)
  }

  /** Reads the first page afresh. Reads that are asked for while one waits share it. */
  function refreshState(projectId: string, state: GitLogProjectState): Promise<void> {
    const queue = queueOf(state)
    if (queue.refreshing) return queue.refreshing
    const run = queue.tail.then(
      guarded(() => {
        queue.refreshing = null
        return readFirstPage(projectId, state)
      }),
    )
    queue.refreshing = run
    queue.tail = run
    return run
  }

  function refresh(projectId: string): Promise<void> {
    const state = states.of(projectId)
    return state ? refreshState(projectId, state) : Promise.resolve()
  }

  async function readNextPage(projectId: string, state: GitLogProjectState): Promise<void> {
    const { view } = state
    if (view.kind !== 'commits' || !view.hasMore) {
      state.loadingMore = false
      return
    }
    const result = await fetchLog({
      projectId,
      head: view.info.head,
      skip: state.commits.length,
      count: logPageSize,
    })
    if (states.of(projectId) !== state) return
    state.loadingMore = false
    if (result.kind === 'commits' && result.head === view.info.head) {
      const known = new Set(state.commits.map((commit) => commit.id))
      state.commits = [...state.commits, ...result.commits.filter((commit) => !known.has(commit.id))]
      state.view = { ...view, hasMore: result.hasMore }
    } else {
      state.moreError =
        result.kind === 'failed' ? result.detail : message('git.log.movedOn')
      // A history that has moved on is read again from the top.
      if (result.kind !== 'failed') void refreshState(projectId, state)
    }
  }

  /** Reads the next page, if there is one. */
  function loadMore(projectId: string): void {
    const state = states.of(projectId)
    if (!state || state.loadingMore || state.view.kind !== 'commits' || !state.view.hasMore) return
    state.loadingMore = true
    state.moreError = null
    const queue = queueOf(state)
    queue.tail = queue.tail.then(
      guarded(async () => {
        try {
          await readNextPage(projectId, state)
        } finally {
          state.loadingMore = false
        }
      }),
    )
  }

  /** Shows a commit's files. Null closes them. */
  async function choose(projectId: string, commit: string | null): Promise<void> {
    const state = states.of(projectId)
    if (!state) return
    if (commit === null) {
      state.detail = null
      return
    }
    state.detail = { commit, result: null }
    let result: CommitResult
    try {
      result = await window.endurance.git.readCommit({ projectId, commit })
    } catch (cause) {
      console.error(cause)
      result = { kind: 'failed', detail: message('git.log.commitUnreadable') }
    }
    // Another commit may have been chosen in the meantime.
    if (states.of(projectId) === state && state.detail?.commit === commit) {
      state.detail = { commit, result }
    }
  }

  /**
   * Chooses a commit by its full id wherever it is in the history: shows the history if it is
   * hidden, reads further pages until the commit is listed, chooses it and has the list scroll
   * to it (IDE-84). Resolves to whether the commit was found; the history of the branch does not
   * have a commit that is not on it.
   */
  async function reveal(projectId: string, commit: string): Promise<boolean> {
    const state = states.of(projectId)
    if (!state) return false
    if (!layout.bottomShown.gitLog) layout.toggleBottom('gitLog')
    if (state.view.kind !== 'commits') await refreshState(projectId, state)
    for (;;) {
      if (states.of(projectId) !== state || state.view.kind !== 'commits') return false
      if (state.commits.some((each) => each.id === commit)) break
      if (!state.view.hasMore) return false
      const known = state.commits.length
      loadMore(projectId)
      await queueOf(state).tail
      // A page that brings nothing new would be read again and again.
      if (state.moreError !== null || state.commits.length === known) return false
    }
    void choose(projectId, commit)
    // The detail below the list has taken its room and the area has been drawn when it scrolls.
    await nextTick()
    state.scrollTo = { commit, seq: (state.scrollTo?.seq ?? 0) + 1 }
    return true
  }

  function setScroll(projectId: string, scrollTop: number): void {
    const state = states.of(projectId)
    if (state) state.scrollTop = scrollTop
  }

  watch(
    () => projects.activeId,
    (id) => {
      const state = id === null ? undefined : states.of(id)
      if (id !== null && state?.stale) void refreshState(id, state)
    },
  )

  return { stateOf, refresh, loadMore, choose, reveal, setScroll }
})
