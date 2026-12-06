/** What "Alle aufklappen" of the file tree opens (IDE-87). Pure; the files store does the opening. */

/**
 * "Alle aufklappen" stops when this many folders are open (counting those that were open before).
 * Every open folder is listed and watched, and a storm of file events lists all of them again
 * (see "Expanding everything" in docs/architecture.md for the measurements).
 */
export const maxOpenFolders = 500

/** What decides which folders "Alle aufklappen" leaves closed. */
export interface ExpandPolicy {
  /** Whether git knows the project. Only then `isIgnored` has anything to say. */
  hasRepository: boolean
  /** Whether git ignores the folder, or a folder above it. */
  isIgnored(path: string): boolean
}

/** The part of a tree row that the decision needs. */
export interface FolderCandidate {
  path: string
  name: string
  kind: 'folder' | 'file' | 'unavailable'
  link: boolean
  expanded: boolean
}

/**
 * Whether "Alle aufklappen" opens the row. Never links, which can lead out of the project or
 * back into it (a loop). With a repository, what git ignores stays closed (node_modules, .nuxt,
 * dist); without one, node_modules and hidden folders do.
 */
export function isExpandable(row: FolderCandidate, policy: ExpandPolicy): boolean {
  if (row.kind !== 'folder' || row.link || row.expanded) return false
  if (policy.hasRepository) return !policy.isIgnored(row.path)
  return row.name !== 'node_modules' && !row.name.startsWith('.')
}
