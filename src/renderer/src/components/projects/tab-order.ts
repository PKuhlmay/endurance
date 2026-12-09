/** The pure parts of moving, parking and dragging project tabs (IDE-127). */

/** The id of the tab element of a project. */
export const projectTabId = (projectId: string): string => `project-tab-${projectId}`

/** How far the pointer has to move, at least, before a press on a tab is a drag. */
export const dragThreshold = 4

export function hasDragStarted(
  from: { x: number; y: number },
  to: { x: number; y: number },
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= dragThreshold
}

export interface TabBox {
  id: string
  left: number
  right: number
}

/**
 * The tab to drop before when the pointer is at `x`, or null for the end of the group. Leave
 * the tab that is dragged out of `tabs`: it leaves its place.
 */
export function slotBefore(tabs: readonly TabBox[], x: number): string | null {
  return tabs.find((tab) => x < (tab.left + tab.right) / 2)?.id ?? null
}

export type ProjectMenuAction = 'left' | 'right' | 'park' | 'unpark' | 'close'

export interface ProjectMenuItem {
  action: ProjectMenuAction
  label: string
  disabled: boolean
  /** The reason, for an item that is greyed out. */
  title?: string
  separatorBefore?: true
}

const atTheEdge = 'Schon am Rand der Gruppe'

/** What the context menu of a project tab offers. */
export function projectMenuItems(state: {
  canLeft: boolean
  canRight: boolean
  parked: boolean
}): ProjectMenuItem[] {
  return [
    {
      action: 'left',
      label: 'Nach links verschieben',
      disabled: !state.canLeft,
      ...(state.canLeft ? {} : { title: atTheEdge }),
    },
    {
      action: 'right',
      label: 'Nach rechts verschieben',
      disabled: !state.canRight,
      ...(state.canRight ? {} : { title: atTheEdge }),
    },
    state.parked
      ? { action: 'unpark', label: 'Wieder aufnehmen', disabled: false, separatorBefore: true }
      : { action: 'park', label: 'Parken', disabled: false, separatorBefore: true },
    { action: 'close', label: 'Schließen', disabled: false, separatorBefore: true },
  ]
}
