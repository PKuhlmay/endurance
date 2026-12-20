import { computed, type ComputedRef } from 'vue'
import type { Project } from '../../../shared/projects'
import { useFilesStore, type FilesState } from '../stores/files'
import { useGitStore } from '../stores/git'
import { useGitMarkersStore } from '../stores/git-markers'
import { isExpandable, maxOpenFolders, type ExpandPolicy } from './expand-all'

/** The two buttons of the file tree's head (IDE-87): what they can do, and doing it. */
export function useFoldAll(
  project: Project,
  state: FilesState | undefined,
  /** Whether the project is in front: a project out of sight does not go through its rows. */
  isActive: () => boolean,
): {
  canExpand: ComputedRef<boolean>
  canCollapse: ComputedRef<boolean>
  expandAll(): void
  collapseAll(): void
} {
  const files = useFilesStore()
  const git = useGitStore()
  const markers = useGitMarkersStore()

  const policy = (): ExpandPolicy => ({
    hasRepository: git.stateOf(project.id)?.status?.kind === 'repository',
    isIgnored: (path) => markers.isIgnored(project.id, path),
  })

  // Every folder that is listed is a row, so the rows say what is left to open.
  const canExpand = computed(() => {
    if (!isActive() || !state || state.status !== 'ready' || state.expanding) return false
    const rules = policy()
    const open = state.rows.filter((row) => row.expanded).length
    return open < maxOpenFolders && state.rows.some((row) => isExpandable(row, rules))
  })
  // While it opens, it can be stopped with this.
  const canCollapse = computed(
    () =>
      isActive() &&
      state?.status === 'ready' &&
      (state.expanding || state.rows.some((row) => row.expanded)),
  )

  return {
    canExpand,
    canCollapse,
    expandAll: () => void files.expandAll(project.id, policy()),
    collapseAll: () => files.collapseAll(project.id),
  }
}
