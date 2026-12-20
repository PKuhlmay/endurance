import type { Ref } from 'vue'

/**
 * The tab to go to for a key of a tab list: arrows move round, Home and End go to the ends.
 * `null` for every other key.
 */
export function tabTarget(key: string, index: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowLeft':
      return (index - 1 + count) % count
    case 'ArrowRight':
      return (index + 1) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/** The part of a key event that `navigate` looks at. */
type TabKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'preventDefault'
>

/**
 * What the strips of tabs (files, Claude sessions, terminals) have in common: finding their tab
 * buttons, moving along them with the keys of a tab list and keeping the active tab in sight.
 */
export function useTabStrip(strip: Ref<HTMLElement | null>) {
  /** The buttons with `role="tab"`, in order. */
  const buttons = (): HTMLElement[] => [
    ...(strip.value?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
  ]

  const focusTab = (index: number): void => buttons()[index]?.focus()

  /** Where a menu for the tab goes: below its left edge. */
  function anchorOf(index: number): { x: number; y: number } {
    const box = buttons()[index]?.getBoundingClientRect()
    return { x: box?.left ?? 0, y: box?.bottom ?? 0 }
  }

  const scrollActiveIntoView = (): void =>
    strip.value
      ?.querySelector('.tab--active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

  /**
   * The keys of a tab list: arrows, Home and End choose a tab. `activate` takes the index of the
   * tab to choose; the cursor then stays on the tab buttons, so that the keys go on working.
   * Returns whether the key was one of these.
   */
  function navigate(
    event: TabKeyEvent,
    index: number,
    count: number,
    activate: (target: number) => void,
  ): boolean {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
    const target = tabTarget(event.key, index, count)
    if (target === null) return false
    event.preventDefault()
    activate(target)
    focusTab(target)
    return true
  }

  return { buttons, focusTab, anchorOf, scrollActiveIntoView, navigate }
}
