import { computed, type ComputedRef } from 'vue'
import type { GitChange } from '../../../shared/git'
import type { Project } from '../../../shared/projects'
import { useGitChangeTreeStore } from '../stores/git-change-tree'
import { changeTreeOf, folderKeys } from './change-tree'

/** The two buttons of the list of changes' head (IDE-87): what they can do, and doing it. */
export function useChangeFolders(
  project: ComputedRef<Project | null>,
  changes: ComputedRef<GitChange[]>,
): {
  canExpand: ComputedRef<boolean>
  canCollapse: ComputedRef<boolean>
  expandAll(): void
  collapseAll(): void
} {
  const folders = useGitChangeTreeStore()

  const keys = computed(() =>
    project.value ? folderKeys(changeTreeOf(project.value.root, changes.value)) : [],
  )
  const isOpen = (key: string): boolean => !!project.value && folders.isExpanded(project.value.id, key)

  return {
    canExpand: computed(() => keys.value.some((key) => !isOpen(key))),
    canCollapse: computed(() => keys.value.some(isOpen)),
    expandAll() {
      if (project.value) folders.expandAll(project.value.id)
    },
    collapseAll() {
      if (project.value) folders.collapseAll(project.value.id, keys.value)
    },
  }
}
