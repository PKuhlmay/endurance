import {
  openFailurePrefix,
  projectChannels,
  type OpenDialogResult,
  type Project,
} from '../../shared/projects'
import type { IpcRegistrar } from '../ipc/handle'
import type { EventSender } from '../ipc/send'
import type { AskTrust } from './dialog'
import { openFailureReason } from './open-failure'
import type { ProjectRegistry } from './registry'

/** Asks the user for folders. Empty if the user cancelled. */
export type ChooseFolders = () => Promise<string[]>

const isString = (value: unknown): value is string => typeof value === 'string'

export function registerProjectsIpc(
  ipc: IpcRegistrar,
  projects: ProjectRegistry,
  chooseFolders: ChooseFolders,
  askTrust: AskTrust,
  send: EventSender,
): void {
  let choosing = false
  /** The questions that are open: one per project, however often the UI asks. */
  const asking = new Map<string, Promise<boolean>>()

  /** The project as it is now, after the user may have trusted it. */
  const current = (project: Project): Project =>
    projects.list().find(({ id }) => id === project.id) ?? project

  /**
   * A folder that is not trusted yet gets the question. The project is open at that point, but
   * nothing in the main process starts anything of it by itself, and the UI only learns of it
   * when this returns. "No" opens it restricted.
   */
  async function askIfUntrusted(project: Project): Promise<Project> {
    if (project.trusted === true) return project
    const answer = asking.get(project.id) ?? askTrust(project.root)
    asking.set(project.id, answer)
    try {
      if (await answer) projects.trust(project.root)
    } finally {
      asking.delete(project.id)
    }
    return current(project)
  }

  async function openDialog(): Promise<OpenDialogResult> {
    const result: OpenDialogResult = { opened: [], failed: [] }
    if (choosing) return result
    choosing = true
    try {
      // One after the other, so the tabs keep the order of the choice.
      for (const folder of await chooseFolders()) {
        try {
          result.opened.push(await askIfUntrusted(await projects.open(folder)))
        } catch (error) {
          console.error(error)
          result.failed.push({ path: folder, reason: await openFailureReason(folder) })
        }
      }
      return result
    } finally {
      choosing = false
    }
  }

  async function askTrustFor(projectId: string): Promise<boolean> {
    const project = projects.list().find(({ id }) => id === projectId)
    if (project === undefined) return false
    return (await askIfUntrusted(project)).trusted === true
  }

  projects.onDidChangeTrust((project) => send(projectChannels.trustChanged, project))

  ipc.handle(projectChannels.list, [], () => projects.list())
  ipc.handle(projectChannels.openDialog, [], openDialog)
  ipc.handle(projectChannels.openPath, [isString], async (path) => {
    try {
      return await askIfUntrusted(await projects.openAllowed(path))
    } catch (error) {
      console.error(error)
      // A folder that is there and was refused is one the app does not allow.
      const reason = await openFailureReason(path)
      throw new Error(`${openFailurePrefix}${reason === 'failed' ? 'denied' : reason}`, { cause: error })
    }
  })
  ipc.handle(projectChannels.close, [isString], (id) => projects.close(id))
  ipc.handle(projectChannels.askTrust, [isString], askTrustFor)
}
