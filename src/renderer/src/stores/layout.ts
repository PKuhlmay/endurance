import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/** The resizable panes: the two side columns (widths) and the bottom pane (height). */
export type PaneId = 'left' | 'right' | 'bottom'

export type PaneSizes = Record<PaneId, number>

/** The two areas side by side in the bottom pane. */
export type BottomArea = 'terminal' | 'gitLog'

/** The room shared by the three columns and the lines between them. */
export interface AreaSize {
  width: number
  height: number
}

export interface Range {
  min: number
  max: number
}

const paneLimits: Readonly<Record<PaneId, Range>> = {
  left: { min: 180, max: 480 },
  // No fixed maximum: Claude, with the cockpit beside it, needs as much width as the window has.
  right: { min: 280, max: Number.POSITIVE_INFINITY },
  bottom: { min: 120, max: 600 },
}
const defaultPaneSizes: Readonly<PaneSizes> = { left: 250, right: 380, bottom: 250 }
/** What the editor column and the editor above the bottom pane keep in any case. */
const centerMinWidth = 360
const editorMinHeight = 160
/** Width of a line between two panes, see PaneSeparator.vue. */
const lineSize = 1

const clamp = (value: number, { min, max }: Range): number => Math.min(Math.max(value, min), max)

/** The limits of a pane, with the maximum lowered to the room there is. */
const within = (pane: PaneId, room: number): Range => ({
  min: paneLimits[pane].min,
  max: clamp(room, paneLimits[pane]),
})

const columnRoom = (area: AreaSize): number => area.width - 2 * lineSize - centerMinWidth
const bottomRoom = (area: AreaSize): number => area.height - lineSize - editorMinHeight

/** The sizes to draw: the preferred ones, as far as the limits and the area allow. */
function fitPaneSizes(preferred: PaneSizes, area: AreaSize | null): PaneSizes {
  let left = clamp(preferred.left, paneLimits.left)
  let right = clamp(preferred.right, paneLimits.right)
  const bottom = clamp(preferred.bottom, paneLimits.bottom)
  if (area === null) return { left, right, bottom }

  // If the columns do not fit, each gives up its share of what it has above its minimum.
  const leftSpare = left - paneLimits.left.min
  const spare = leftSpare + right - paneLimits.right.min
  const cut = Math.min(left + right - columnRoom(area), spare)
  if (cut > 0) {
    const leftCut = Math.round((cut * leftSpare) / spare)
    left -= leftCut
    right -= cut - leftCut
  }
  return { left, right, bottom: clamp(bottom, within('bottom', bottomRoom(area))) }
}

export const useLayoutStore = defineStore('layout', () => {
  /**
   * The sizes the user chose. A small window draws less without forgetting them. This is the
   * state to keep across restarts; any value is safe to assign, `sizes` applies the limits.
   */
  const preferred = ref<PaneSizes>({ ...defaultPaneSizes })
  /** Unknown until the layout has measured itself. */
  const area = ref<AreaSize | null>(null)

  /**
   * Which of the two areas in the bottom pane the user wants to see. State to keep across
   * restarts, like `preferred`. A hidden area stays mounted: its shell goes on running.
   */
  const bottomShown = ref<Record<BottomArea, boolean>>({ terminal: true, gitLog: true })
  /** Without either of them, the bottom pane and its line are gone, and the editor is higher. */
  const bottomVisible = computed(() => bottomShown.value.terminal || bottomShown.value.gitLog)

  function toggleBottom(area: BottomArea): void {
    bottomShown.value = { ...bottomShown.value, [area]: !bottomShown.value[area] }
  }

  const sizes = computed(() => fitPaneSizes(preferred.value, area.value))

  /** How far each pane can be resized right now, without taking room from another one. */
  const ranges = computed<Record<PaneId, Range>>(() => {
    const room = area.value
    if (room === null) return paneLimits
    return {
      left: within('left', columnRoom(room) - sizes.value.right),
      // The left column gives way down to its minimum, see `resize`.
      right: within('right', columnRoom(room) - paneLimits.left.min),
      bottom: within('bottom', bottomRoom(room)),
    }
  })

  function setArea(size: AreaSize): void {
    area.value = size
  }

  function resize(pane: PaneId, size: number): void {
    const value = clamp(Math.round(size), ranges.value[pane])
    if (pane === 'bottom') {
      preferred.value = { ...preferred.value, bottom: value }
      return
    }
    // Both columns share the width. Keeping the drawn width of the other one means that it
    // stays where it is, even if a small window had narrowed it.
    const { left, right } = sizes.value
    // A wider right column takes the room it needs from the left one.
    const room = area.value === null ? left : columnRoom(area.value) - value
    preferred.value =
      pane === 'right'
        ? { ...preferred.value, left: Math.min(left, room), right: value }
        : { ...preferred.value, left: value, right }
  }

  return {
    preferred,
    bottomShown,
    bottomVisible,
    area,
    sizes,
    ranges,
    setArea,
    resize,
    toggleBottom,
  }
})
