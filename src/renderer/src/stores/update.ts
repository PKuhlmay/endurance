import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { UpdateDialog } from '../../../shared/update'

/**
 * The dialog for a new version, and for the result of "Nach Updates suchen…". The main process
 * runs the flow and says what the dialog shows; the answers of its buttons go back there.
 */
export const useUpdateStore = defineStore('update', () => {
  const dialog = ref<UpdateDialog | null>(null)
  let unsubscribe: (() => void) | null = null

  async function start(): Promise<void> {
    if (unsubscribe !== null) return
    let pushed = false
    unsubscribe = window.endurance.update.onChanged((state) => {
      pushed = true
      dialog.value = state
    })
    // The page may have been loaded after the dialog opened. A push that came while the answer
    // was on its way is newer than it.
    try {
      const state = await window.endurance.update.getState()
      if (!pushed) dialog.value = state
    } catch (error) {
      console.error(error)
    }
  }

  function stop(): void {
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    dialog: computed(() => dialog.value),
    start,
    stop,
    install: () => window.endurance.update.install(),
    dismiss: () => window.endurance.update.dismiss(),
    skip: () => window.endurance.update.skip(),
    openReleasePage: () => window.endurance.update.openReleasePage(),
  }
})
