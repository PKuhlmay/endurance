import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { AppUsage } from '../../../shared/usage'
import { appendPoint, pointOf, type HistoryPoint } from '../usage/history'

/**
 * The memory and CPU of the whole app, sampled by the main process while the page is visible,
 * and the last ten minutes of it for the charts.
 */
export const useUsageStore = defineStore('usage', () => {
  const usage = ref<AppUsage | null>(null)
  const history = shallowRef<HistoryPoint[]>([])
  let unsubscribe: (() => void) | null = null

  // A minimized or hidden window has nobody to look at the numbers.
  const follow = (): void => window.endurance.usage.watch(!document.hidden)

  function start(): void {
    if (unsubscribe !== null) return
    unsubscribe = window.endurance.usage.onChanged((sample) => {
      usage.value = sample
      history.value = appendPoint(history.value, pointOf(sample, Date.now()))
    })
    document.addEventListener('visibilitychange', follow)
    follow()
  }

  function stop(): void {
    if (unsubscribe === null) return
    unsubscribe()
    unsubscribe = null
    document.removeEventListener('visibilitychange', follow)
    window.endurance.usage.detail(false)
    window.endurance.usage.watch(false)
  }

  /** The popover with the details opens or closes: only open does it need the costly readings. */
  function showDetail(open: boolean): void {
    window.endurance.usage.detail(open)
  }

  return {
    usage: computed(() => usage.value),
    history: computed(() => history.value),
    start,
    stop,
    showDetail,
  }
})
