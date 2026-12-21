/** How a change is written in the UI. */
import type { GitChange, GitChangeKind } from '../../../shared/git'
import { baseName, folderPart, relativePath } from '../../../shared/paths'
import { t } from '../i18n'

/** The status letters of the design: in German geändert, neu, gelöscht, umbenannt, Konflikt. */
export function changeLetter(kind: GitChangeKind): string {
  switch (kind) {
    case 'modified':
      return t('git.change.letter.modified')
    case 'added':
      return t('git.change.letter.added')
    case 'deleted':
      return t('git.change.letter.deleted')
    case 'renamed':
      return t('git.change.letter.renamed')
    case 'conflicted':
      return t('git.change.letter.conflicted')
  }
}

const kindWord = (kind: GitChangeKind): string => {
  switch (kind) {
    case 'modified':
      return t('git.change.modified')
    case 'added':
      return t('git.change.added')
    case 'deleted':
      return t('git.change.deleted')
    case 'renamed':
      return t('git.change.renamed')
    case 'conflicted':
      return t('git.change.conflicted')
  }
}

export function changeWord({ kind, repository, partlyStaged }: GitChange): string {
  if (repository === 'nested') return t('git.change.nested')
  const word =
    repository === 'submodule' ? t('git.change.submodule', { word: kindWord(kind) }) : kindWord(kind)
  return partlyStaged ? `${word}, ${t('git.change.partlyStaged')}` : word
}

/** `path` as seen from the project's folder, with "/". */
export const belowRoot = (root: string, path: string): string => relativePath(root, path) ?? path

export const nameOf = baseName

/** The folder of a file below the project's folder; empty for a file right in it. */
export const folderOf = (root: string, path: string): string => folderPart(belowRoot(root, path))

/**
 * The name of a changed file for assistive technology: its name, its folder, what happened to it
 * (`word`) and, after a rename, where it was: the tooltip is not read to the keyboard.
 */
export function fileLabel(
  root: string,
  path: string,
  originalPath: string | null,
  word: string,
): string {
  const from =
    originalPath === null ? '' : t('git.change.renamedFrom', { path: belowRoot(root, originalPath) })
  return [nameOf(path), folderOf(root, path), word, from].filter(Boolean).join(', ')
}
