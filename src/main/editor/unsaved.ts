import { editorChannels, type UnsavedFiles } from '../../shared/editor'
import type { MainContext } from '../domain'
import type { UnsavedAtRisk } from '../terminal/questions'

/** How long a "save all" may take before it counts as failed. */
const saveAllLimitMs = 60_000

/** What the main process knows of the text that is not saved, for the question before quitting. */
export interface UnsavedRegistry {
  /** The unsaved files by project, as the page said last. Empty for a project that is not open. */
  unsaved(): UnsavedAtRisk[]
  /**
   * Asks the page to save every file that is not saved. True if nothing is left unsaved; false if
   * a save failed or the page did not answer, and then the window must stay open.
   */
  saveAll(): Promise<boolean>
}

const isString = (value: unknown): value is string => typeof value === 'string'

/**
 * A list of file names from the page. The limits only stop nonsense: a real list that did not
 * pass would leave the question without its files, or keep a project from closing.
 */
export const isFileNames = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 10_000 &&
  value.every((name) => isString(name) && name.length <= 32_767)

const isUnsavedFiles = (value: unknown): value is UnsavedFiles[] =>
  Array.isArray(value) &&
  value.length <= 200 &&
  value.every(
    (entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      isString((entry as UnsavedFiles).projectId) &&
      isFileNames((entry as UnsavedFiles).files),
  )

const isRequest = (value: unknown): value is number => Number.isSafeInteger(value)
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/**
 * The page reports its unsaved files whenever they change (IDE-192). The window's close event
 * needs the answer at once, which a question to the page would not give: Electron wants
 * `preventDefault` in the same turn.
 */
export function registerUnsaved({
  ipc,
  send,
  projects,
}: Pick<MainContext, 'ipc' | 'send' | 'projects'>): UnsavedRegistry {
  let reported: UnsavedFiles[] = []
  let request = 0
  const waiting = new Map<number, (saved: boolean) => void>()

  ipc.on(editorChannels.reportUnsaved, [isUnsavedFiles], (list) => {
    reported = list
  })
  ipc.on(editorChannels.savedAll, [isRequest, isBoolean], (id, saved) => {
    waiting.get(id)?.(saved)
  })

  return {
    unsaved: () =>
      reported.flatMap(({ projectId, files }) => {
        const project = projects.list().find((each) => each.id === projectId)
        return project && files.length > 0 ? [{ project: project.name, files }] : []
      }),
    saveAll() {
      const id = (request += 1)
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => settle(false), saveAllLimitMs)
        const settle = (saved: boolean): void => {
          clearTimeout(timer)
          waiting.delete(id)
          resolve(saved)
        }
        waiting.set(id, settle)
        send(editorChannels.saveAll, id)
      })
    },
  }
}
