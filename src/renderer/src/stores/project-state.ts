import { effectScope, type EffectScope } from 'vue'
import type { Project } from '../../../shared/projects'
import { useProjectsStore } from './projects'

export interface ProjectStates<State> {
  /**
   * The state of an open project, created on first use. Undefined for a project that is not
   * open, so a late answer cannot bring the state of a closed one back.
   */
  of(projectId: string): State | undefined
}

/**
 * State that each open project has once: it survives switching tabs and is dropped when the
 * project closes. `create` runs in its own effect scope, so its watchers stop then, and
 * `onScopeDispose` is the place for other cleanup. Call this once, in the setup of a Pinia
 * store. State that the UI shows has to be reactive (`reactive`, `ref`).
 */
export function createProjectStates<State>(
  create: (project: Project) => State,
): ProjectStates<State> {
  const projects = useProjectsStore()
  const states = new Map<string, { state: State; scope: EffectScope }>()

  projects.onDidClose(({ id }) => {
    states.get(id)?.scope.stop()
    states.delete(id)
  })

  return {
    of(projectId) {
      // Reading the list first lets a computed notice that the project closed or came back.
      const project = projects.find(projectId)
      if (!project) return undefined
      let entry = states.get(projectId)
      if (!entry) {
        // Detached: the state must not end with the component that happened to ask first.
        const scope = effectScope(true)
        entry = { state: scope.run(() => create(project)) as State, scope }
        states.set(projectId, entry)
      }
      return entry.state
    },
  }
}
