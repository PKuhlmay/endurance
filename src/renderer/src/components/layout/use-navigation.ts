import { nextTick, onBeforeUnmount, onMounted } from 'vue'
import { announce } from '../../a11y/announcer'
import { t } from '../../i18n'
import { isModalOpen } from '../../modal'
import { navigationKey, stepAround, type NavigationKey } from '../../navigation-keys'
import { isTextMenuKey, textMenuRequest } from '../../text-menu'
import { useProjectsStore } from '../../stores/projects'
import { openLastHtmlPath } from '../../terminal/html-links'
import { useLayoutStore } from '../../stores/layout'
import {
  areaOf,
  areaOrder,
  columnOfArea,
  focusArea,
  isShown,
  nextArea,
  focusTarget,
  type AreaId,
} from './area-focus'

/**
 * The keys of `navigation-keys.ts` for the whole window (IDE-167). A terminal lets them
 * through, so they work wherever the focus is. A dialog that lies over the window keeps them.
 */
export function useNavigation(): void {
  const projects = useProjectsStore()
  const layout = useLayoutStore()

  /**
   * A folded column is one stop on the way, at its first area, and arriving there unfolds it. If
   * nothing in it can take the focus, the way goes on.
   */
  async function moveToArea(direction: 1 | -1): Promise<void> {
    let from = areaOf(document.activeElement)
    const stop = (area: AreaId): boolean => {
      const place = columnOfArea[area]
      return place !== undefined && layout.folded[place.column]
        ? place.first
        : focusTarget(area) !== null
    }
    for (let step = 0; step < areaOrder.length; step += 1) {
      const area = nextArea(from, direction, stop)
      if (area === null) return
      const place = columnOfArea[area]
      if (place !== undefined && layout.reveal(place.column)) await nextTick()
      if (focusArea(area)) return
      from = area
    }
  }

  /** The tab of the next project, in the order the tabs are shown in, across both groups. */
  function moveToProject(direction: 1 | -1): void {
    const next = stepAround([...projects.unparked, ...projects.parked], projects.active, direction)
    if (next === null || next === projects.active) return
    const area: AreaId = areaOf(document.activeElement) ?? 'project-tabs'
    projects.activate(next.id)
    // The view of the project that comes to the front takes a few frames to be ready for the
    // cursor; until then the area's own element is waited for, then the next best one goes.
    void nextTick().then(() => focusSoon(area, 30))
  }

  function focusSoon(area: AreaId, frames: number): void {
    if (focusArea(area, frames > 0)) return
    if (frames > 0) requestAnimationFrame(() => focusSoon(area, frames - 1))
    else focusArea('project-tabs')
  }

  /** Brings the next file tab of the project in front, as a click on it does. */
  function moveToFileTab(direction: 1 | -1): void {
    const strip = [
      ...document.querySelectorAll<HTMLElement>(
        `[data-testid="area-editor"] [role="tablist"][aria-label="${t('editor.tab.list')}"]`,
      ),
    ].find(isShown)
    const tabs = [...(strip?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const current = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? null
    const next = stepAround(tabs, current, direction)
    if (next !== null && next !== current) next.click()
  }

  const actions: Record<NavigationKey, () => void> = {
    'next-area': () => void moveToArea(1),
    'previous-area': () => void moveToArea(-1),
    'next-project': () => moveToProject(1),
    'previous-project': () => moveToProject(-1),
    'next-file-tab': () => moveToFileTab(1),
    'previous-file-tab': () => moveToFileTab(-1),
    'open-html-path': () => {
      if (!openLastHtmlPath()) announce(t('keyboard.html.none'))
    },
  }

  /** The menu key is down, and a menu of the app has opened for it. */
  let menuKeyTaken = false

  function onKeydown(event: KeyboardEvent): void {
    // Also in a field of a dialog: the menu of a text field belongs to the field (IDE-196).
    if (!event.isComposing && !event.defaultPrevented && isTextMenuKey(event)) {
      const request = textMenuRequest()
      if (request) {
        event.preventDefault()
        window.endurance.menu.showTextMenu(request)
      }
    }
    if (event.key === 'ContextMenu') menuKeyTaken = event.defaultPrevented
    if (isTextMenuKey(event)) return
    if (event.isComposing || event.defaultPrevented || isModalOpen()) return
    const key = navigationKey(event)
    if (key === null) return
    event.preventDefault()
    actions[key]()
  }

  /** On Windows, Chromium opens its menu when the menu key is let go of: it would be a second one. */
  function onKeyup(event: KeyboardEvent): void {
    if (event.key !== 'ContextMenu') return
    if (menuKeyTaken) event.preventDefault()
    menuKeyTaken = false
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('keyup', onKeyup)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('keyup', onKeyup)
  })
}
