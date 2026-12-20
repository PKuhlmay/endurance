import { defineStore } from 'pinia'
import { watch } from 'vue'
import type { UnsavedFiles } from '../../../shared/editor'
import { relativePath } from '../../../shared/paths'
import type { Project } from '../../../shared/projects'
import { useEditorStore } from './editor'
import { useProjectsStore } from './projects'

/**
 * What asks, and what is told, when a project, the window or the app closes (IDE-192). One
 * question serves all three: the main process asks it natively, with the unsaved files, what
 * runs in the terminals and the Claude sessions, and a git operation under way. For the window
 * and quitting it knows the unsaved files from the report below, and asks this page to save
 * them if the user wants "Alle speichern und beenden".
 */
export const useClosingStore = defineStore('closing', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()

  const namesOf = (project: Project, paths: readonly string[]): string[] =>
    paths.map((path) => relativePath(project.root, path) ?? path)

  /**
   * Saves every unsaved file of the project. False if one is left, so that nothing closes: the
   * first file that could not be saved is shown, with what is wrong with it.
   */
  async function saveAll(project: Project): Promise<boolean> {
    let all = true
    for (const path of await editor.unsavedFiles(project.id)) {
      if (await editor.save(project.id, path)) continue
      if (all) {
        // Quitting saves the projects behind the one in front, too.
        projects.activate(project.id)
        editor.showFile(project.id, path)
      }
      all = false
    }
    return all
  }

  projects.registerCloseGuard(async (project) => {
    // Waits for a save that is under way: it may settle a file.
    const unsaved = await editor.unsavedFiles(project.id)
    // So that the user sees which project the question is about.
    if (unsaved.length > 0) projects.activate(project.id)
    const answer = await window.endurance.terminal.confirmCloseProject(
      project.id,
      namesOf(project, unsaved),
    )
    if (answer === 'cancel') return false
    return answer === 'close' || (await saveAll(project))
  })

  /** The unsaved files of every open project, for the main process. */
  const report = (): UnsavedFiles[] =>
    projects.projects.flatMap((project) => {
      const files = namesOf(project, editor.unsavedPathsOf(project.id))
      return files.length > 0 ? [{ projectId: project.id, files }] : []
    })

  /** Keeps the main process told, and answers its wish to save everything. Returns the way to stop. */
  function connect(): () => void {
    const bridge = window.endurance.editor
    const stopReport = watch(report, (list) => bridge.reportUnsaved(list), { immediate: true })
    const stopSaving = bridge.onSaveAll((id) => {
      void (async () => {
        let saved = true
        for (const project of projects.projects) {
          if (!(await saveAll(project))) saved = false
        }
        bridge.answerSaveAll(id, saved)
      })()
    })
    return () => {
      stopReport()
      stopSaving()
    }
  }

  return { connect, saveAll }
})
