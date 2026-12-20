import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { columnKey } from '../../column-keys'
import { isModalOpen } from '../../modal'
import { useLayoutStore, type Column } from '../../stores/layout'
import { focusArea } from './area-focus'

/** The element of each column, as `WorkbenchLayout` gives it. */
const columnId: Readonly<Record<Column, string>> = { left: 'pane-left', right: 'pane-right' }

/**
 * Folding the side columns away from the keyboard (IDE-175), and the rule that the focus never
 * stays in a column that is folded: it goes to the editor, or to the project tabs if the editor
 * has nothing to take it. A click on the button of the rail has the focus on the button, which is
 * not in the column, so nothing moves then.
 */
export function useColumnFold(): void {
  const layout = useLayoutStore()

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.defaultPrevented || isModalOpen()) return
    const column = columnKey(event)
    if (column === null) return
    event.preventDefault()
    layout.toggleFold(column)
  }

  // Before the page is updated: the column still holds the element that has the focus.
  watch(
    () => ({ ...layout.folded }),
    (now, before) => {
      const leaving = (['left', 'right'] as const).filter(
        (column) =>
          now[column] &&
          !before[column] &&
          document.getElementById(columnId[column])?.contains(document.activeElement) === true,
      )
      if (leaving.length === 0) return
      void nextTick().then(() => {
        if (!focusArea('editor')) focusArea('project-tabs')
      })
    },
  )

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
