import { projectChannels, type OpenDialogResult } from '../../shared/projects'
import type { IpcRegistrar } from '../ipc/handle'
import type { ProjectRegistry } from './registry'

/** Asks the user for folders. Empty if the user cancelled. */
export type ChooseFolders = () => Promise<string[]>

const isString = (value: unknown): value is string => typeof value === 'string'

export function registerProjectsIpc(
  ipc: IpcRegistrar,
  projects: ProjectRegistry,
  chooseFolders: ChooseFolders,
): void {
  let choosing = false

  async function openDialog(): Promise<OpenDialogResult> {
    const result: OpenDialogResult = { opened: [], failed: [] }
    if (choosing) return result
    choosing = true
    try {
      // One after the other, so the tabs keep the order of the choice.
      for (const folder of await chooseFolders()) {
        try {
          result.opened.push(await projects.open(folder))
        } catch (error) {
          console.error(error)
          result.failed.push(folder)
        }
      }
      return result
    } finally {
      choosing = false
    }
  }

  ipc.handle(projectChannels.list, [], () => projects.list())
  ipc.handle(projectChannels.openDialog, [], openDialog)
  ipc.handle(projectChannels.openPath, [isString], (path) => projects.openAllowed(path))
  ipc.handle(projectChannels.close, [isString], (id) => projects.close(id))
}
