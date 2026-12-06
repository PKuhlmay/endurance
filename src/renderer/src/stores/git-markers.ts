/**
 * IDE-32: what the file tree and the editor show about changes, for any file by its path: the
 * change that git lists for it, and the text to compare it with.
 */
import { defineStore } from 'pinia'
import { computed, toRaw, type ComputedRef } from 'vue'
import type { GitChange } from '../../../shared/git'
import { isIgnoredPath } from '../git/ignored'
import { useGitStore } from './git'
import { createProjectStates } from './project-state'

/** A file, as the editor holds it. */
interface FileRef {
  projectId: string
  path: string
}

/** Git writes composed names; the file tree has what is on disk. */
const keyOf = (path: string): string => path.normalize('NFC')

export const useGitMarkersStore = defineStore('git-markers', () => {
  const git = useGitStore()

  /**
   * The listed changes of a project by path, built once per status and not per row. Folders
   * (nested repositories, submodules) are left out: the tree marks files.
   */
  const states = createProjectStates((project): ComputedRef<ReadonlyMap<string, GitChange>> => {
    return computed(() => {
      const status = git.stateOf(project.id)?.status
      const changes = new Map<string, GitChange>()
      if (status?.kind !== 'repository') return changes
      // Not tracked per change: the list is replaced as a whole.
      for (const change of toRaw(status).changes) {
        if (change.repository === null) changes.set(keyOf(change.path), change)
      }
      return changes
    })
  })

  /** What git ignores in a project, built once per status. */
  const ignoredStates = createProjectStates((project): ComputedRef<ReadonlySet<string>> => {
    return computed(() => {
      const status = git.stateOf(project.id)?.status
      return status?.kind === 'repository'
        ? new Set(toRaw(status).ignored.map(keyOf))
        : new Set<string>()
    })
  })

  /** Whether git ignores this file or folder, or a folder above it (IDE-73). */
  const isIgnored = (projectId: string, path: string): boolean => {
    const ignored = ignoredStates.of(projectId)?.value
    return ignored !== undefined && isIgnoredPath(ignored, keyOf(path))
  }

  /** The change that git lists for this file, if it does. */
  const changeOf = (projectId: string, path: string): GitChange | undefined =>
    states.of(projectId)?.value.get(keyOf(path))

  /**
   * Changes when the text to compare the file with may be another one, and is null while there
   * is no repository to ask. Typing and saving do not change it.
   */
  function baseKeyOf({ projectId, path }: FileRef): string | null {
    const status = git.stateOf(projectId)?.status
    if (status?.kind !== 'repository') return null
    const change = changeOf(projectId, path)
    // A file that git does not have is all new, unless it is ignored: then it is not listed.
    return [status.head.commit ?? '', change?.kind === 'added', change?.originalPath ?? '', path]
      .map(String)
      .join('\0')
  }

  const texts = new WeakMap<object, { key: string; text: Promise<string | null> }>()

  /**
   * The text to compare an open file with, see `GitMarkersApi.committedText`. Read once for as
   * long as `baseKeyOf` stays the same. Null without a repository, and after a failure.
   */
  function committedTextOf(file: FileRef): Promise<string | null> {
    const key = baseKeyOf(file)
    if (key === null) return Promise.resolve(null)
    const known = texts.get(file)
    if (known?.key === key) return known.text
    const text = window.endurance.git
      .committedText(file.projectId, file.path, changeOf(file.projectId, file.path)?.originalPath ?? null)
      .catch((cause: unknown) => {
        console.error(cause)
        // So that the next ask tries again.
        if (texts.get(file)?.text === text) texts.delete(file)
        return null
      })
    texts.set(file, { key, text })
    return text
  }

  return { changeOf, isIgnored, baseKeyOf, committedTextOf }
})
