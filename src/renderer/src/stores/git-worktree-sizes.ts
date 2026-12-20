/** The disk space of the worktrees (IDE-93): what the main process measured, per project. */
import { defineStore } from 'pinia'
import { onScopeDispose, reactive } from 'vue'
import {
  emptySizes,
  needsMeasuring,
  type WorktreeSizes,
} from '../../../shared/git-worktree-sizes'
import { createProjectStates } from './project-state'

export const useGitWorktreeSizesStore = defineStore('git-worktree-sizes', () => {
  const states = createProjectStates(() => reactive<{ snapshot: WorktreeSizes }>({
    snapshot: { ...emptySizes },
  }))

  const snapshotOf = (projectId: string): WorktreeSizes | undefined =>
    states.of(projectId)?.snapshot

  function take(projectId: string, snapshot: WorktreeSizes): void {
    const state = states.of(projectId)
    // A slow answer must not undo a newer one that came by an event.
    if (state && snapshot.revision > state.snapshot.revision) state.snapshot = snapshot
  }

  async function read(projectId: string): Promise<void> {
    try {
      take(projectId, await window.endurance.git.readWorktreeSizes(projectId))
    } catch (cause) {
      console.error(cause)
    }
  }

  /** Starts a measurement; nothing happens while one runs. */
  async function measure(projectId: string): Promise<void> {
    try {
      take(projectId, await window.endurance.git.measureWorktreeSizes(projectId))
    } catch (cause) {
      console.error(cause)
    }
  }

  /** The window opened: what is known, and a new measurement if it is old or there is none. */
  async function open(projectId: string, now: number = Date.now()): Promise<void> {
    await read(projectId)
    const snapshot = snapshotOf(projectId)
    if (snapshot && needsMeasuring(snapshot, now)) await measure(projectId)
  }

  const stopChanges = window.endurance.git.onWorktreeSizesChanged(({ projectId, snapshot }) =>
    take(projectId, snapshot),
  )
  onScopeDispose(stopChanges)

  return { snapshotOf, read, measure, open }
})
