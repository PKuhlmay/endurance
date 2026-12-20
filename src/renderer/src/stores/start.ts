import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import { message, type LocalizedText } from '../../../shared/i18n'
import type {
  CloneProgress,
  NewProjectResult,
  RecentProject,
  StartFailure,
} from '../../../shared/start'
import { t } from '../i18n'
import { useProjectsStore } from './projects'

export const useStartStore = defineStore('start', () => {
  const recent = shallowRef<readonly RecentProject[]>([])
  const branches = shallowRef<Readonly<Record<string, string>>>({})
  const loaded = shallowRef(false)
  const loadedAt = shallowRef(0)
  const error = shallowRef<string | null>(null)
  const cloning = shallowRef(false)
  const progress = shallowRef<CloneProgress | null>(null)
  const createError = shallowRef<StartFailure | null>(null)
  const projects = useProjectsStore()
  /** Answers to an older request are dropped. */
  let latest = 0

  /** Apart from the list: asking git can take a while, the first time even seconds. */
  async function loadBranches(request: number): Promise<void> {
    try {
      const found = await window.endurance.start.recentBranches()
      if (request === latest) branches.value = found
    } catch (cause) {
      console.error(cause)
    }
  }

  async function load(): Promise<void> {
    const request = ++latest
    createError.value = null
    try {
      const list = await window.endurance.start.listRecent()
      if (request !== latest) return
      recent.value = list
      loadedAt.value = Date.now()
      error.value = null
      void loadBranches(request)
    } catch (cause) {
      console.error(cause)
      // An older request must not leave its failure next to the list of a newer one.
      if (request === latest) error.value = t('start.error.loadRecent')
    } finally {
      loaded.value = true
    }
  }

  async function remove(root: string): Promise<void> {
    try {
      await window.endurance.start.removeRecent(root)
    } catch (cause) {
      console.error(cause)
      error.value = t('start.error.removeEntry')
      return
    }
    await load()
  }

  /** A call for a clone or a new project; a rejected one becomes a failure. */
  async function ask(
    call: () => Promise<NewProjectResult>,
    failureMessage: LocalizedText,
  ): Promise<NewProjectResult> {
    try {
      return await call()
    } catch (cause) {
      console.error(cause)
      return { status: 'failed', message: failureMessage, detail: null }
    }
  }

  /** Lets the user choose where to clone to. Null if cancelled. */
  const chooseCloneFolder = (): Promise<string | null> => window.endurance.start.chooseCloneFolder()

  async function clone(address: string, folderName: string): Promise<NewProjectResult> {
    if (cloning.value) return { status: 'cancelled' }
    cloning.value = true
    const stopProgress = window.endurance.start.onCloneProgress((step) => (progress.value = step))
    const result = await ask(
      () => window.endurance.start.clone(address, folderName),
      message('start.error.clone'),
    )
    stopProgress()
    progress.value = null
    // Before the tab appears: that can take away the view that cancels a running clone.
    cloning.value = false
    if (result.status === 'opened') projects.show([result.project])
    return result
  }

  async function cancelClone(): Promise<void> {
    try {
      await window.endurance.start.cancelClone()
    } catch (cause) {
      console.error(cause)
    }
  }

  /** Resolves to whether a new project was opened. */
  async function createProject(): Promise<boolean> {
    createError.value = null
    const result = await ask(
      () => window.endurance.start.createProject(),
      message('start.error.create'),
    )
    if (result.status === 'failed') createError.value = result
    if (result.status !== 'opened') return false
    projects.show([result.project])
    return true
  }

  return {
    /** The latest first. */
    recent: computed(() => recent.value),
    /** By root. Fills in after the list. */
    branches: computed(() => branches.value),
    loaded: computed(() => loaded.value),
    /** When the list was read: what its times are relative to. */
    loadedAt: computed(() => loadedAt.value),
    error: computed(() => error.value),
    /** The × of the notices: forget what went wrong. */
    dismissError: (): void => {
      error.value = null
    },
    dismissCreateError: (): void => {
      createError.value = null
    },
    load,
    remove,
    /** Whether a clone is running. */
    cloning: computed(() => cloning.value),
    /** Of the running clone, once git reports some. */
    progress: computed(() => progress.value),
    chooseCloneFolder,
    clone,
    cancelClone,
    /** Why the last new project could not be created. */
    createError: computed(() => createError.value),
    createProject,
  }
})
