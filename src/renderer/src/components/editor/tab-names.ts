import { folderPart, pathParts, relativePath } from '../../../../shared/paths'

/** What the telling apart of tabs needs of a tab. */
export interface NamedTab {
  id: string
  name: string
  /** The file, or for a comparison the file that it compares: absolute, or relative to the project. */
  path: string
  /** What tells a comparison from the file; null for a file. */
  detail: string | null
}

/**
 * The ids that tie the tabs of the editor area to what they show (IDE-176). All tabs of a
 * project show in one place, so there is one panel for them; a tab is named by its index
 * because a path may hold characters that an id cannot.
 */
export const editorPanelId = (projectId: string): string => `editor-panel-${projectId}`
export const editorTabId = (projectId: string, index: number): string => `editor-tab-${projectId}-${index}`

/** The folder of the file below the project folder, as its names. Empty for a file in the folder itself. */
const foldersOf = (root: string, path: string): string[] =>
  pathParts(folderPart(relativePath(root, path) ?? path)).filter((part) => part !== '')

/**
 * For tabs that would read the same ("index.ts" twice), the end of the folder that tells them
 * apart: as many of the last folders as it takes for each to be different from the others
 * ("a", "b"; or "src/x", "lib/x"). A tab with a name of its own gets nothing, and neither does a
 * file in the project folder next to one in a folder. IDE-196.
 */
export function folderHints(tabs: readonly NamedTab[], root: string): Map<string, string> {
  const groups = new Map<string, NamedTab[]>()
  for (const tab of tabs) {
    const key = `${tab.name}\0${tab.detail ?? ''}`
    groups.set(key, [...(groups.get(key) ?? []), tab])
  }
  const hints = new Map<string, string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const folders = group.map((tab) => foldersOf(root, tab.path))
    const deepest = Math.max(...folders.map((parts) => parts.length))
    const tail = (parts: string[], depth: number): string => parts.slice(-depth).join('/')
    // The fewest folders that make them all different; if none does, all of them.
    let depth = 1
    while (
      depth < deepest &&
      new Set(folders.map((parts) => tail(parts, depth))).size < folders.length
    ) {
      depth++
    }
    group.forEach((tab, index) => {
      const hint = tail(folders[index] ?? [], depth)
      if (hint !== '') hints.set(tab.id, hint)
    })
  }
  return hints
}

/** Whether a strip of tabs that scrolls has more to show on either side. */
export interface Overflow {
  before: boolean
  after: boolean
}

/** Subpixel positions and rounding must not make a strip that fits look as if it scrolls. */
const slack = 1

export function overflowOf(strip: Pick<HTMLElement, 'scrollLeft' | 'scrollWidth' | 'clientWidth'>): Overflow {
  return {
    before: strip.scrollLeft > slack,
    after: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - slack,
  }
}
