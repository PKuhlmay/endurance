import { allFilterId, type JiraFilter } from '../../../shared/jira'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * The gap of the row (0 is before the first chip, `boxes.length` after the last) that a dragged
 * chip would go into with the pointer at (`x`, `y`): next to the chip under the pointer, or the
 * nearest one, before it on its left half and after it on its right half. Chips wrap, so the
 * distance counts in both directions. Never less than `first`.
 */
export function slotAt(boxes: readonly Box[], x: number, y: number, first: number): number {
  let nearest = 0
  let best = Infinity
  boxes.forEach((box, index) => {
    const dx = Math.max(box.left - x, 0, x - box.right)
    const dy = Math.max(box.top - y, 0, y - box.bottom)
    const distance = Math.hypot(dx, dy)
    if (distance < best) {
      best = distance
      nearest = index
    }
  })
  const box = boxes[nearest]
  const after = box !== undefined && x >= (box.left + box.right) / 2
  return Math.max(first, nearest + (after ? 1 : 0))
}

/** Where a filter from place `from` ends up when it is dropped into gap `slot` of the row. */
export function placeAfterDrop(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot
}

/**
 * The row with the filter `id` at place `to` (its place afterwards, counted from 0), clamped to
 * the row. "Alle" stays in front: it does not move, and nothing is put before it. Returns `filters`
 * itself when nothing changes.
 */
export function moveFilter(filters: readonly JiraFilter[], id: string, to: number): JiraFilter[] {
  const from = filters.findIndex((each) => each.id === id)
  if (from < 0 || id === allFilterId) return filters as JiraFilter[]
  const first = filters[0]?.id === allFilterId ? 1 : 0
  const target = Math.min(Math.max(to, first), filters.length - 1)
  if (target === from) return filters as JiraFilter[]
  const next = [...filters]
  const [moved] = next.splice(from, 1)
  next.splice(target, 0, moved as JiraFilter)
  return next
}
