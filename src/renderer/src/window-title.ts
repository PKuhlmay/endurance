import { computed, watchEffect } from 'vue'
import { baseName } from '../../shared/paths'
import { useEditorStore } from './stores/editor'
import { useProjectsStore } from './stores/projects'

export const appName = 'Endurance'

/**
 * The title of the window, from what is in front (IDE-175): "main.ts — weather — Endurance". Only
 * the name of the file, never the path. It is what the system lists the window by (window menu,
 * Mission Control, screen readers); the title bar the user sees is the app's own and stays as it is.
 */
export function windowTitle(file: string | null, project: string | null): string {
  if (project === null) return appName
  return [...(file === null ? [] : [baseName(file)]), project, appName].join(' — ')
}

/** Keeps `document.title`, and with it the title of the window, up to date. */
export function useWindowTitle(): void {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const file = computed(() => {
    const id = projects.active?.id
    return id === undefined ? null : (editor.stateOf(id)?.activePath ?? null)
  })
  watchEffect(() => {
    document.title = windowTitle(file.value, projects.active?.name ?? null)
  })
}
