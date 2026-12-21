/** The pure parts of moving, parking and dragging project tabs (IDE-127). */
import { t } from '../../i18n'

/** The id of the tab element of a project. */
export const projectTabId = (projectId: string): string => `project-tab-${projectId}`

/** The areas of the window that show one view per project (`ProjectViews`). */
export const projectViewAreas = ['files', 'editor', 'terminal', 'claude'] as const
export type ProjectViewArea = (typeof projectViewAreas)[number]

/** The id of the view that an area shows for a project: a panel of the tab of that project. */
export const projectViewId = (area: ProjectViewArea, projectId: string): string =>
  `project-view-${area}-${projectId}`

/** What the tab of a project controls: the views of all the areas, as ids for `aria-controls`. */
export const projectViewIds = (projectId: string): string =>
  projectViewAreas.map((area) => projectViewId(area, projectId)).join(' ')

/** How far the pointer has to move, at least, before a press on a tab is a drag. */
export const dragThreshold = 4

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
  /** What the entry does, in a line under it (IDE-196). */
  hint?: string
  separatorBefore?: true
}

/** What the context menu of a project tab offers. */
export function projectMenuItems(state: {
  canLeft: boolean
  canRight: boolean
  parked: boolean
}): ProjectMenuItem[] {
  const atTheEdge = t('projects.menu.atEdge')
  return [
    {
      action: 'left',
      label: t('projects.menu.left'),
      disabled: !state.canLeft,
      ...(state.canLeft ? {} : { title: atTheEdge }),
    },
    {
      action: 'right',
      label: t('projects.menu.right'),
      disabled: !state.canRight,
      ...(state.canRight ? {} : { title: atTheEdge }),
    },
    state.parked
      ? {
          action: 'unpark',
          label: t('projects.menu.unpark'),
          disabled: false,
          hint: t('projects.menu.unparkHint'),
          separatorBefore: true,
        }
      : {
          action: 'park',
          label: t('projects.menu.park'),
          disabled: false,
          hint: t('projects.menu.parkHint'),
          separatorBefore: true,
        },
    { action: 'close', label: t('common.close'), disabled: false, separatorBefore: true },
  ]
}
