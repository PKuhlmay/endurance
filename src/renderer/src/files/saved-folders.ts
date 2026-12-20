/** Which unfolded folders of a project are kept across restarts, and how they come back (IDE-196). Pure. */
import { parentPath, relativePath } from '../../../shared/paths'
import { stateLimits } from '../../../shared/state'

/**
 * Folders that are listed together when the tree is restored. Each answer is one call to the main
 * process, and the rows are drawn once per batch, not once per folder (see `loadAll`).
 */
export const restoreBatch = 20

const depthOf = (root: string, path: string): number | null => {
  const below = relativePath(root, path)
  return below === null ? null : below.split('/').length
}

/**
 * The folders to keep: those that are unfolded and in sight, i.e. with every folder above them
 * unfolded too (what the tree remembers inside a collapsed folder is not in sight), the
 * shallowest `stateLimits.folders` of them, so that each is kept with the ones it can only be
 * restored through. Ordered by depth, then by name, so the same set is always the same list and a
 * report is only sent for a real change.
 */
export function foldersToKeep(expanded: Iterable<string>, root: string): string[] {
  const found: { path: string; depth: number }[] = []
  for (const path of expanded) {
    const depth = depthOf(root, path)
    if (depth !== null) found.push({ path, depth })
  }
  found.sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const kept = new Set<string>()
  for (const { path } of found) {
    if (kept.size >= stateLimits.folders) break
    const parent = parentPath(path)
    if (parent === root || kept.has(parent)) kept.add(path)
  }
  return [...kept]
}

/** The saved folders by depth, shallowest first: a folder can only be opened once its parent is. */
export function restoreLevels(saved: readonly string[], root: string): string[][] {
  const levels = new Map<number, string[]>()
  for (const path of foldersToKeep(saved, root)) {
    const depth = depthOf(root, path)
    if (depth !== null) levels.set(depth, [...(levels.get(depth) ?? []), path])
  }
  return [...levels.entries()].sort((a, b) => a[0] - b[0]).map(([, paths]) => paths)
}

/** The same list in pieces of at most `size`. */
export function inBatches<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = []
  for (let at = 0; at < items.length; at += size) batches.push(items.slice(at, at + size))
  return batches
}
