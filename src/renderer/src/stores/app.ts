import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AppInfo } from '../../../shared/app'

export const useAppStore = defineStore('app', () => {
  const info = ref<AppInfo | null>(null)
  const failed = ref(false)

  async function load(): Promise<void> {
    try {
      info.value = await window.endurance.app.getInfo()
      failed.value = false
    } catch (error) {
      console.error(error)
      failed.value = true
    }
  }

  return { info: computed(() => info.value), failed: computed(() => failed.value), load }
})
