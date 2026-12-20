/**
 * What the stores of tabs have in common (IDE-197): which tab takes the place of a closed one,
 * and the set of tabs of Claude sessions and of terminals. Plain functions on plain data.
 */

/** The tabs of one area of a project: the sessions of Claude, or the terminals. */
export interface TabSet<T extends { id: string }> {
  tabs: T[]
  activeId: string | null
  /** Counts up whenever the cursor should go into the active tab. */
  focusRequests: number
}

/**
 * The tab that takes the place of the one that stood at `index` in the list `rest`, which no
 * longer has it: the right neighbour, and after the last tab the left one.
 */
export function neighbourAfterClose<T>(rest: readonly T[], index: number): T | undefined {
  return rest[index] ?? rest[index - 1]
}

/** Puts a tab of the set in front. False if the set has none with this id. */
export function activateTab<T extends { id: string }>(
  set: TabSet<T>,
  id: string,
  focus: boolean,
): boolean {
  if (!set.tabs.some((tab) => tab.id === id)) return false
  set.activeId = id
  if (focus) set.focusRequests++
  return true
}

/**
 * Takes a tab out of the set. If it was in front, its neighbour comes to the front and gets the
 * cursor. False if the set has no tab with this id.
 */
export function removeTab<T extends { id: string }>(set: TabSet<T>, id: string): boolean {
  const index = set.tabs.findIndex((tab) => tab.id === id)
  if (index < 0) return false
  set.tabs.splice(index, 1)
  if (set.activeId === id) {
    set.activeId = neighbourAfterClose(set.tabs, index)?.id ?? null
    set.focusRequests++
  }
  return true
}
