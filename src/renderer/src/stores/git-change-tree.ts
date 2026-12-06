/** Which folders of the list of changes are closed, per project (IDE-74). Not kept across restarts. */
import { defineStore } from 'pinia'
import { reactive } from 'vue'
import { createProjectStates } from './project-state'

export const useGitChangeTreeStore = defineStore('git-change-tree', () => {
  /** A folder is open unless its key is in `closed`. */
  const states = createProjectStates(() => reactive({ closed: new Set<string>() }))

  /** `key` is `FolderNode.key`. */
  const isExpanded = (projectId: string, key: string): boolean =>
    states.of(projectId)?.closed.has(key) !== true

  function setExpanded(projectId: string, key: string, expanded: boolean): void {
    const state = states.of(projectId)
    if (!state) return
    if (expanded) state.closed.delete(key)
    else state.closed.add(key)
  }

  const toggle = (projectId: string, key: string): void =>
    setExpanded(projectId, key, !isExpanded(projectId, key))

  /** Opens every folder (IDE-87), including those that are not in the list any more. */
  function expandAll(projectId: string): void {
    states.of(projectId)?.closed.clear()
  }

  /** Closes the folders with these keys; `keys` is every folder of the list. */
  function collapseAll(projectId: string, keys: Iterable<string>): void {
    const state = states.of(projectId)
    if (!state) return
    for (const key of keys) state.closed.add(key)
  }

  return { isExpanded, setExpanded, toggle, expandAll, collapseAll }
})
