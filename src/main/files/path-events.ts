/**
 * The events of the file watcher of a project, before the tree turns them into reports about
 * folders: one path each, relative to the project, or null when the watcher does not say which.
 * Other domains that need to know what changed on disk (the SCSS server does, and the editor
 * for its open files) listen here instead of watching the project a second time. The watcher
 * starts with the first listing of the tree and ends with the project.
 */
export type PathListener = (projectId: string, relative: string | null) => void

const listeners = new Set<PathListener>()

/** Returns the way to stop listening. */
export function onDidChangePath(listener: PathListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitPathChange(projectId: string, relative: string | null): void {
  // One listener that throws must not stop the others, nor end in the callback of `fs.watch`.
  for (const listener of listeners) {
    try {
      listener(projectId, relative)
    } catch (error) {
      console.error(error)
    }
  }
}

/** The projects whose file watcher is running, and so whose events can be waited for. */
const watched = new Set<string>()

export function setProjectWatched(projectId: string, running: boolean): void {
  if (running) watched.add(projectId)
  else watched.delete(projectId)
}

/** Whether events of this project are coming: false if its watcher failed or has not started. */
export const isProjectWatched = (projectId: string): boolean => watched.has(projectId)
