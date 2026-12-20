/**
 * IDE-85: "Zu .gitignore hinzufügen" for the file tree and the list of changes. Which paths
 * qualify comes from the status; the main process checks it again before it writes.
 */
import { defineStore } from 'pinia'
import { computed, toRaw, type ComputedRef } from 'vue'
import type { GitIgnoreResult } from '../../../shared/git-ignore'
import { childPath, relativePath } from '../../../shared/paths'
import { nameOf } from '../git/change-text'
import { isIgnoredPath } from '../git/ignored'
import { show, t } from '../i18n'
import { useEditorStore } from './editor'
import { useFilesStore } from './files'
import { useGitStore } from './git'
import { useGitMarkersStore } from './git-markers'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'

type Refused = Extract<GitIgnoreResult, { ok: false }>

/** Git writes composed names; the file tree has what is on disk. */
const keyOf = (path: string): string => path.normalize('NFC')

function refusal(result: Refused, name: string): string {
  switch (result.reason) {
    case 'not-untracked':
      return t('git.ignore.notUntracked', { name })
    case 'unusable-name':
      return t('git.ignore.unusableName', { name })
    case 'failed': {
      const detail = result.detail ? `\n${show(result.detail)}` : ''
      return `${t('git.ignore.failed')}${detail}`
    }
  }
}

export const useGitIgnoreStore = defineStore('git-ignore', () => {
  const git = useGitStore()
  const markers = useGitMarkersStore()
  const editor = useEditorStore()
  const projects = useProjectsStore()
  const files = useFilesStore()

  /** What git neither tracks nor ignores in a project, built once per status. */
  const untrackedStates = createProjectStates(
    (project): ComputedRef<ReadonlySet<string>> =>
      computed(() => {
        const status = git.stateOf(project.id)?.status
        return status?.kind === 'repository'
          ? new Set(toRaw(status).untracked.map(keyOf))
          : new Set<string>()
      }),
  )

  /** The same for the repositories inside a project, each with the folder it holds. */
  const nestedStates = createProjectStates(
    (project): ComputedRef<{ root: string; untracked: ReadonlySet<string> }[]> =>
      computed(() => {
        const status = git.stateOf(project.id)?.status
        if (status?.kind !== 'repository') return []
        return (toRaw(status).nestedUntracked ?? []).map(({ root, untracked }) => ({
          root: keyOf(root),
          untracked: new Set(untracked.map(keyOf)),
        }))
      }),
  )

  /** The innermost repository inside the project that holds the path, with what it leaves untracked. */
  function innerRepositoryOf(
    projectId: string,
    key: string,
  ): { root: string; untracked: ReadonlySet<string> } | undefined {
    return nestedStates
      .of(projectId)
      ?.value.filter(({ root }) => relativePath(root, key) !== null)
      .sort((a, b) => b.root.length - a.root.length)[0]
  }

  /**
   * Whether the file or folder can go into `.gitignore`: git does not track it (a folder: nothing
   * in it) and does not ignore it yet.
   */
  function canIgnore(projectId: string, path: string): boolean {
    const untracked = untrackedStates.of(projectId)?.value
    if (untracked === undefined) return false
    const key = keyOf(path)
    // Below another repository, its own list decides: the innermost one that holds the path.
    const inner = innerRepositoryOf(projectId, key)
    if (!isIgnoredPath(inner?.untracked ?? untracked, key)) return false
    return !markers.isIgnored(projectId, path)
  }

  /**
   * Appends the path to the `.gitignore` of its repository. A buffer of that file with unsaved
   * text stops it: the text is not on disk, so the line would not be where the user looks.
   * Says why if it does not happen, in the place where it was asked for: the notice of the file
   * tree for `tree`, that of the changes area for `changes` (IDE-195). That the entry is there
   * already is a note, not a failure. Resolves to whether the file was written.
   */
  async function add(
    projectId: string,
    path: string,
    origin: 'tree' | 'changes' = 'changes',
  ): Promise<boolean> {
    const state = git.stateOf(projectId)
    const project = projects.find(projectId)
    if (!state || !project) return false
    git.setError(projectId, null)
    git.setNote(projectId, null)
    const name = nameOf(path)
    const say = (text: string, harmless = false): void => {
      if (origin === 'tree') files.say(projectId, text, 'tree', harmless)
      else if (harmless) git.setNote(projectId, text)
      else git.setError(projectId, text)
    }

    // The one of the repository that holds the path: an inner repository, else the project's
    // folder. A repository above the project is out of the editor's reach.
    const top = innerRepositoryOf(projectId, keyOf(path))?.root ?? project.root
    // Both in one Unicode form: the editor keeps the name as the disk gave it, `top` is composed.
    const unsaved = (await editor.unsavedFiles(projectId)).map(keyOf)
    if (unsaved.includes(keyOf(childPath(top, '.gitignore')))) {
      say(t('git.ignore.unsaved', { name }))
      return false
    }

    let result: GitIgnoreResult
    try {
      result = await window.endurance.git.addToGitignore(projectId, path)
    } catch (cause) {
      console.error(cause)
      result = { ok: false, reason: 'failed', detail: null }
    }
    if (git.stateOf(projectId) !== state) return false
    if (!result.ok) say(refusal(result, name))
    else if (!result.added) say(t('git.ignore.already', { name }), true)
    await git.refresh(projectId)
    return result.ok && result.added
  }

  return { canIgnore, add }
})
