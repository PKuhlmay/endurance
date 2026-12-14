/** How a change is written in the UI. */
import type { GitChange, GitChangeKind } from '../../../shared/git'
import { baseName, folderPart, relativePath } from '../../../shared/paths'

/** The status letters of the design: geändert, neu, gelöscht, umbenannt, Konflikt. */
export const changeLetters: Record<GitChangeKind, string> = {
  modified: 'M',
  added: 'N',
  deleted: 'D',
  renamed: 'R',
  conflicted: 'K',
}

const words: Record<GitChangeKind, string> = {
  modified: 'geändert',
  added: 'neu',
  deleted: 'gelöscht',
  renamed: 'umbenannt',
  conflicted: 'Konflikt',
}

export const countText = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`

export function changeWord({ kind, repository }: GitChange): string {
  if (repository === 'nested') return 'eigenes Repository'
  return repository === 'submodule' ? `Untermodul, ${words[kind]}` : words[kind]
}

/** `path` as seen from the project's folder, with "/". */
export const belowRoot = (root: string, path: string): string => relativePath(root, path) ?? path

export const nameOf = baseName

/** The folder of a file below the project's folder; empty for a file right in it. */
export const folderOf = (root: string, path: string): string => folderPart(belowRoot(root, path))
