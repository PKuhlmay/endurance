/** The worktrees of the project's repository (IDE-92): the only caller of the bridge for them. */
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref } from 'vue'
import type { RemovedBranch } from '../../../shared/claude'
import type { Worktree, WorktreeListing } from '../../../shared/git-worktrees'
import type { LocalizedText } from '../../../shared/i18n'
import { t } from '../i18n'
import { useClaudeStore } from './claude'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'
import { fileManagerName } from '../platform'

/** Two reads of the list that are closer together than this are one. */
const minGapMs = 1000

/** What an action has to tell the user, and whether it is a problem or only news. */
export interface ActionNote {
  text: LocalizedText
  problem: boolean
}

interface WorktreeState {
  /** Null until the first answer. */
  listing: WorktreeListing | null
  /** The changed files per worktree folder; null where git could not say. */
  changes: Record<string, number | null>
  /** Counts the reads, so that only the latest answer is taken. */
  requests: number
  readAt: number
  /** The timer of a read that came too soon after the last one, or null. */
  catchUp: ReturnType<typeof setTimeout> | null
  /** The folders whose changes are being counted. */
  counting: Set<string>
}

/** What a removal says: the folder is in the Trash, and what became of the copy's branch (IDE-194). */
function removedText(name: string, branch: RemovedBranch | null): LocalizedText {
  if (branch === null) return t('git.worktree.removed', { name })
  return t(branch.deleted ? 'git.worktree.removedBranchDeleted' : 'git.worktree.removedBranchStays', {
    name,
    branch: branch.name,
  })
}

export const useGitWorktreesStore = defineStore('git-worktrees', () => {
  const states = createProjectStates(() =>
    reactive<WorktreeState>({
      listing: null,
      changes: {},
      requests: 0,
      readAt: 0,
      catchUp: null,
      counting: new Set(),
    }),
  )

  /** What the window was resized to; kept while the app runs. */
  const windowSize = ref({ width: 640, height: 560 })
  /** Whether the window is pinned: open beside the work, not modal. Kept while the app runs. */
  const windowPinned = ref(false)

  function setWindowPinned(pinned: boolean): void {
    windowPinned.value = pinned
  }

  function setWindowSize(width: number, height: number): void {
    windowSize.value = { width, height }
  }

  const stateOf = (projectId: string): Readonly<WorktreeState> | undefined =>
    states.of(projectId)

  const worktreesOf = (projectId: string): Worktree[] | null => {
    const listing = states.of(projectId)?.listing
    return listing?.kind === 'worktrees' ? listing.worktrees : null
  }

  /** Reads the list again. `force` also reads when it was read a moment ago. */
  async function refresh(projectId: string, force = false): Promise<void> {
    const state = states.of(projectId)
    if (!state) return
    const now = Date.now()
    if (!force && now - state.readAt < minGapMs) {
      // Not dropped: what came in is read once the gap is over, however many came.
      state.catchUp ??= setTimeout(() => {
        state.catchUp = null
        void refresh(projectId, true)
      }, minGapMs - (now - state.readAt))
      return
    }
    state.readAt = now
    const request = ++state.requests
    let listing: WorktreeListing
    try {
      listing = await window.endurance.git.listWorktrees(projectId)
    } catch (cause) {
      // Not for a project that has closed meanwhile.
      if (states.of(projectId) !== state) return
      console.error(cause)
      // The window shows this instead of waiting for an answer that does not come.
      listing = { kind: 'error', detail: t('git.worktree.listFailed') }
    }
    if (states.of(projectId) !== state || state.requests !== request) return
    // The same list again changes nothing, and must not make the window redraw.
    if (JSON.stringify(state.listing) !== JSON.stringify(listing)) state.listing = listing
    // The count of a worktree that is gone would stay for as long as the project is open.
    if (listing.kind === 'worktrees') {
      const folders = new Set(listing.worktrees.map(({ folder }) => folder))
      const counts = Object.entries(state.changes)
      const kept = counts.filter(([folder]) => folders.has(folder))
      if (kept.length < counts.length) state.changes = Object.fromEntries(kept)
    }
  }

  /** Counts the changed files of these worktrees, a few at a time on the main process' side. */
  async function loadChanges(projectId: string, folders: readonly string[]): Promise<void> {
    const state = states.of(projectId)
    if (!state) return
    await Promise.all(
      folders
        .filter((folder) => !state.counting.has(folder))
        .map(async (folder) => {
          state.counting.add(folder)
          try {
            const count = await window.endurance.git.worktreeChanges(projectId, folder)
            if (states.of(projectId) === state) state.changes[folder] = count
          } catch (cause) {
            if (states.of(projectId) === state) {
              console.error(cause)
              state.changes[folder] = null
            }
          } finally {
            state.counting.delete(folder)
          }
        }),
    )
  }

  const projects = useProjectsStore()
  const claude = useClaudeStore()

  /** "Als Projekt öffnen": the worktree becomes a tab. Resolves to why not, or null. */
  async function openAsProject(projectId: string, folder: string): Promise<LocalizedText | null> {
    try {
      const result = await window.endurance.git.openWorktree(projectId, folder)
      if (result.status === 'failed') return result.message
      projects.show([result.project])
      return null
    } catch (cause) {
      console.error(cause)
      return t('git.worktree.openFailed')
    }
  }

  /** "Im Finder zeigen". Resolves to why not, or null. */
  async function reveal(projectId: string, folder: string): Promise<LocalizedText | null> {
    try {
      const result = await window.endurance.git.revealWorktree(projectId, folder)
      return result.status === 'failed' ? result.message : null
    } catch (cause) {
      console.error(cause)
      return t('git.worktree.revealFailed', { fileManager: fileManagerName() })
    }
  }

  /**
   * "Entfernen …": the main process asks the question and does the rest. Afterwards the list
   * is read again, whatever the answer was. Resolves to what the user has to be told, or null
   * where they answered "keep": a removal says that it happened and what became of the branch,
   * and only a refusal is a problem.
   */
  async function removeCopy(projectId: string, name: string): Promise<ActionNote | null> {
    let note: ActionNote | null
    try {
      const result = await window.endurance.claude.removeCopy(projectId, name)
      note =
        result.status === 'refused'
          ? { text: result.message, problem: true }
          : result.status === 'removed'
            ? { text: result.notice ?? removedText(name, result.branch), problem: false }
            : null
    } catch (cause) {
      console.error(cause)
      note = { text: t('git.worktree.removeFailed'), problem: true }
    }
    await refresh(projectId, true)
    void claude.refreshCopies(projectId)
    return note
  }

  // The status of the project's own repository changes with every commit and branch switch.
  const stopChanges = window.endurance.git.onChanged(({ projectId }) => {
    if (states.of(projectId)?.listing) void refresh(projectId)
  })
  onScopeDispose(stopChanges)

  return {
    stateOf,
    worktreesOf,
    refresh,
    loadChanges,
    openAsProject,
    reveal,
    removeCopy,
    windowSize: computed(() => windowSize.value),
    windowPinned: computed(() => windowPinned.value),
    setWindowPinned,
    setWindowSize,
  }
})
