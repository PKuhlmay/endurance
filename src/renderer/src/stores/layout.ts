import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/** The resizable panes: the two side columns (widths) and the bottom pane (height). */
export type PaneId = 'left' | 'right' | 'bottom'

export type PaneSizes = Record<PaneId, number>

/** The two areas side by side in the bottom pane. */
export type BottomArea = 'terminal' | 'gitLog'

/** The side columns, which can be folded away (IDE-175). */
export type Column = 'left' | 'right'

export type FoldedColumns = Record<Column, boolean>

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
export const centerMinWidth = 360
const editorMinHeight = 160
/** Width of a line between two panes, see PaneSeparator.vue. */
const lineSize = 1

const clamp = (value: number, { min, max }: Range): number => Math.min(Math.max(value, min), max)

/** The limits of a pane, with the maximum lowered to the room there is. */
const within = (pane: PaneId, room: number): Range => ({
  min: paneLimits[pane].min,
  max: clamp(room, paneLimits[pane]),
})

/** What the columns that are open and the lines beside them can take of the area's width. */
const columnRoom = (area: AreaSize, folded: FoldedColumns): number =>
  area.width - (folded.left ? 0 : lineSize) - (folded.right ? 0 : lineSize) - centerMinWidth
const bottomRoom = (area: AreaSize): number => area.height - lineSize - editorMinHeight

/**
 * The sizes to draw: the preferred ones, as far as the limits and the area allow. A folded
 * column takes no room, and keeps its width (limited, like any other) for when it comes back.
 */
function fitPaneSizes(
  preferred: PaneSizes,
  area: AreaSize | null,
  folded: FoldedColumns,
): PaneSizes {
  let left = clamp(preferred.left, paneLimits.left)
  let right = clamp(preferred.right, paneLimits.right)
  const bottom = clamp(preferred.bottom, paneLimits.bottom)
  if (area === null) return { left, right, bottom }

  // If the columns do not fit, each gives up its share of what it has above its minimum.
  const leftSpare = folded.left ? 0 : left - paneLimits.left.min
  const spare = leftSpare + (folded.right ? 0 : right - paneLimits.right.min)
  const open = (folded.left ? 0 : left) + (folded.right ? 0 : right)
  const cut = Math.min(open - columnRoom(area, folded), spare)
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

  /** Shows an area of the bottom pane, the other one stays as it is. */
  function showBottom(area: BottomArea): void {
    if (!bottomShown.value[area]) toggleBottom(area)
  }

  /**
   * Which side columns are folded away (IDE-175): out of the layout, but mounted, so that a
   * Claude session in the right one goes on running. State to keep across restarts. The widths
   * stay in `preferred`, and come back with the column.
   */
  const folded = ref<FoldedColumns>({ left: false, right: false })

  function toggleFold(column: Column): void {
    folded.value = { ...folded.value, [column]: !folded.value[column] }
  }

  /** Unfolds a column that something has been opened in. True if it was folded. */
  function reveal(column: Column): boolean {
    if (!folded.value[column]) return false
    toggleFold(column)
    return true
  }

  const sizes = computed(() => fitPaneSizes(preferred.value, area.value, folded.value))

  /** How far each pane can be resized right now, without taking room from another one. */
  const ranges = computed<Record<PaneId, Range>>(() => {
    const room = area.value
    if (room === null) return paneLimits
    const free = columnRoom(room, folded.value)
    return {
      left: within('left', free - (folded.value.right ? 0 : sizes.value.right)),
      // The left column gives way down to its minimum, see `resize`; a folded one gives it all.
      right: within('right', free - (folded.value.left ? 0 : paneLimits.left.min)),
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
    // A folded column keeps the width it had, and has no room to give.
    const left = folded.value.left ? preferred.value.left : sizes.value.left
    const right = folded.value.right ? preferred.value.right : sizes.value.right
    // A wider right column takes the room it needs from the left one.
    const room = area.value === null ? left : columnRoom(area.value, folded.value) - value
    preferred.value =
      pane === 'right'
        ? { ...preferred.value, left: folded.value.left ? left : Math.min(left, room), right: value }
        : { ...preferred.value, left: value, right }
  }

  /** Takes over what was kept across restarts; what the last run did not keep stays. */
  function take(kept: {
    panes?: PaneSizes | null
    bottomShown?: Record<BottomArea, boolean>
    foldedColumns?: FoldedColumns
  }): void {
    if (kept.panes) preferred.value = { ...kept.panes }
    if (kept.bottomShown) bottomShown.value = { ...kept.bottomShown }
    if (kept.foldedColumns) folded.value = { ...kept.foldedColumns }
  }

  return {
    preferred: computed(() => preferred.value),
    bottomShown: computed(() => bottomShown.value),
    bottomVisible,
    folded: computed(() => folded.value),
    area: computed(() => area.value),
    sizes,
    ranges,
    setArea,
    take,
    resize,
    toggleBottom,
    showBottom,
    toggleFold,
    reveal,
  }
})
