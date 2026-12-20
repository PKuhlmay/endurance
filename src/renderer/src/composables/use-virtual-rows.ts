import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

interface Sight {
  scrollTop: number
  height: number
  /** How many rows the list has. */
  count: number
  /** The row that has the focus or is in the tab order: it is drawn wherever the scroll is. */
  kept: number
  rowHeight: number
  /** Rows drawn above and below those in sight. */
  overscan: number
}

/**
 * The indexes of the rows to draw: those in sight with `overscan` on both sides, and the kept one,
 * in the order of the list (which is also the order for screen readers).
 */
export function drawnIndexes({ scrollTop, height, count, kept, rowHeight, overscan }: Sight): number[] {
  const first = Math.max(Math.floor(scrollTop / rowHeight) - overscan, 0)
  const end = Math.min(Math.ceil((scrollTop + height) / rowHeight) + overscan, count)
  const indexes: number[] = []
  for (let index = first; index < end; index++) indexes.push(index)
  if (kept < first) indexes.unshift(kept)
  else if (kept >= end && kept < count) indexes.push(kept)
  return indexes
}

interface VirtualRowsOptions {
  viewport: Ref<HTMLElement | null>
  count: () => number
  kept: () => number
  rowHeight: number
  overscan: number
  /** Where the list starts, if it is not at the top. */
  initialScrollTop?: number
  /** The viewport has a new size (also once when it is mounted). */
  onResize?: () => void
  /** The list was scrolled. */
  onScroll?: (scrollTop: number) => void
}

/**
 * A list that draws only the rows in sight (changes, history). It follows the size and the scroll
 * of its viewport; the component draws `indexes`, and puts `onScroll` on the viewport.
 */
export function useVirtualRows(options: VirtualRowsOptions) {
  const scrollTop = ref(options.initialScrollTop ?? 0)
  const height = ref(0)

  const indexes = computed(() =>
    drawnIndexes({
      scrollTop: scrollTop.value,
      height: height.value,
      count: options.count(),
      kept: options.kept(),
      rowHeight: options.rowHeight,
      overscan: options.overscan,
    }),
  )

  let observer: ResizeObserver | undefined
  onMounted(() => {
    const element = options.viewport.value
    if (!element) return
    if (options.initialScrollTop !== undefined) element.scrollTop = options.initialScrollTop
    observer = new ResizeObserver(() => {
      height.value = element.clientHeight
      options.onResize?.()
    })
    observer.observe(element)
    height.value = element.clientHeight
    options.onResize?.()
  })
  onBeforeUnmount(() => observer?.disconnect())

  function onScroll(): void {
    scrollTop.value = options.viewport.value?.scrollTop ?? 0
    options.onScroll?.(scrollTop.value)
  }

  return { scrollTop, height, indexes, onScroll }
}
