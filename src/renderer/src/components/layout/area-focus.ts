/**
 * Moving the focus between the areas of the window (IDE-167). The areas are the ones that
 * `WorkbenchLayout` marks with `data-testid="area-…"`; this is the order the eye reads them in.
 */
export const areaOrder = [
  'project-tabs',
  'tool-rail',
  'files',
  'changes',
  'editor',
  'terminal',
  'git-log',
  'claude',
  'status-bar',
] as const

export type AreaId = (typeof areaOrder)[number]

const isArea = (value: string): value is AreaId => areaOrder.some((area) => area === value)

/**
 * The side column that holds an area, and whether the area is the one that F6 stops at when the
 * column is folded: a folded column is one stop, and the stop unfolds it (IDE-175).
 */
export const columnOfArea: Readonly<Partial<Record<AreaId, { column: 'left' | 'right'; first: boolean }>>> = {
  files: { column: 'left', first: true },
  changes: { column: 'left', first: false },
  claude: { column: 'right', first: true },
}

/** The area that an element is in, or null for one outside every area (a separator). */
export function areaOf(element: Element | null): AreaId | null {
  const marked = element?.closest('[data-testid^="area-"]')
  const name = marked?.getAttribute('data-testid')?.slice('area-'.length)
  if (name === undefined) return null
  // The title bar holds the project tabs and the search; they are one stop.
  if (name === 'title-bar') return 'project-tabs'
  return isArea(name) ? name : null
}

/**
 * The area after (or before) `from` that can take the focus, going round the window. With no
 * `from`, the first (or last) one.
 */
export function nextArea(
  from: AreaId | null,
  direction: 1 | -1,
  usable: (area: AreaId) => boolean,
): AreaId | null {
  const count = areaOrder.length
  const start = from === null ? (direction === 1 ? -1 : count) : areaOrder.indexOf(from)
  for (let step = 1; step <= count; step += 1) {
    const area = areaOrder[(((start + direction * step) % count) + count) % count]
    if (area !== undefined && usable(area)) return area
  }
  return null
}

const tabbable =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** What a program that has the keyboard gets the focus in: the terminal's input, the editor. */
const preferred: Partial<Record<AreaId, string>> = {
  'project-tabs': '[role="tab"][aria-selected="true"]',
  editor: '.cm-content',
  terminal: '.xterm-helper-textarea',
  claude: '.xterm-helper-textarea',
}

/** Whether the element is on the screen now: not in a hidden project view, not folded away. */
export function isShown(element: Element): boolean {
  return (
    element.getClientRects().length > 0 &&
    element.closest('[inert], [hidden]') === null &&
    getComputedStyle(element).visibility !== 'hidden'
  )
}

/**
 * Where the focus goes in an area, or null if the area has nothing to focus now. `onlyPreferred`
 * leaves out the fallback to the first element that Tab reaches: the terminal of a project that
 * has just come to the front is not ready for the cursor a moment later.
 */
export function focusTarget(
  area: AreaId,
  page: ParentNode = document,
  onlyPreferred = false,
): HTMLElement | null {
  const root = page.querySelector(
    area === 'project-tabs' ? '[data-testid="area-title-bar"]' : `[data-testid="area-${area}"]`,
  )
  if (!root || !isShown(root)) return null
  const find = (selector: string | undefined): HTMLElement | null =>
    selector === undefined
      ? null
      : ([...root.querySelectorAll<HTMLElement>(selector)].find(isShown) ?? null)
  const wanted = find(preferred[area])
  return wanted ?? (onlyPreferred && preferred[area] !== undefined ? null : find(tabbable))
}

/** Puts the focus into the area. False if it could not. */
export function focusArea(area: AreaId, onlyPreferred = false): boolean {
  const target = focusTarget(area, document, onlyPreferred)
  target?.focus()
  return target !== null && document.activeElement === target
}
