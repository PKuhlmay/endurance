import { inRootSpelling, isAtOrBelowPath } from '../../../../shared/paths'
import { isInNodeModules, pathOfUri } from './paths'
import type { TextEdit, WorkspaceEdit } from './types'

/** The edits of one file of a rename, with the file as a path. */
export interface FileEdits {
  path: string
  edits: TextEdit[]
}

export type RenamePlan = { ok: true; files: FileEdits[] } | { ok: false; message: string }

const refuse = (message: string): RenamePlan => ({ ok: false, message })

const before = (a: TextEdit, b: TextEdit): number =>
  a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character

const endsBefore = (a: TextEdit, b: TextEdit): boolean =>
  a.range.end.line < b.range.start.line ||
  (a.range.end.line === b.range.start.line && a.range.end.character <= b.range.start.character)

/**
 * What a rename of a server may change, or why it must not happen at all. A rename is only
 * carried out whole, so one thing that is not allowed refuses all of it:
 *
 * - File operations (create, rename, delete): the server may change text, nothing else.
 * - Anything in `node_modules`: those files belong to the packages. A rename can reach them
 *   when it starts where a name is also something in a library (the spike found a Vue helper).
 * - Anything outside the project.
 * - Edits that overlap, which no text can follow.
 */
export function planRename(edit: WorkspaceEdit | null, root: string): RenamePlan {
  const byPath = new Map<string, TextEdit[]>()
  const add = (uri: string, edits: TextEdit[]): string | null => {
    const named = pathOfUri(uri)
    if (named === null) return 'Die Umbenennung betrifft eine Datei, die nicht auf diesem Rechner liegt.'
    if (isInNodeModules(named)) {
      return 'Die Umbenennung würde Dateien in node_modules ändern. Es wurde nichts geändert.'
    }
    if (!isAtOrBelowPath(named, root)) {
      return 'Die Umbenennung würde Dateien außerhalb des Projekts ändern. Es wurde nichts geändert.'
    }
    const path = inRootSpelling(root, named)
    byPath.set(path, [...(byPath.get(path) ?? []), ...edits])
    return null
  }

  for (const change of edit?.documentChanges ?? []) {
    if ('kind' in change) {
      return refuse(
        'Die Umbenennung würde Dateien anlegen, verschieben oder löschen. Das ist hier nicht erlaubt. Es wurde nichts geändert.',
      )
    }
    const problem = add(change.textDocument.uri, change.edits)
    if (problem) return refuse(problem)
  }
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
    const problem = add(uri, edits)
    if (problem) return refuse(problem)
  }

  const files: FileEdits[] = []
  for (const [path, edits] of byPath) {
    if (edits.length === 0) continue
    const sorted = [...edits].sort(before)
    for (let index = 1; index < sorted.length; index++) {
      const previous = sorted[index - 1]
      const current = sorted[index]
      if (previous && current && !endsBefore(previous, current)) {
        return refuse('Die Änderungen des Servers überschneiden sich. Es wurde nichts geändert.')
      }
    }
    files.push({ path, edits: sorted })
  }
  if (files.length === 0) return refuse('Hier lässt sich nichts umbenennen.')
  return { ok: true, files: files.sort((a, b) => a.path.localeCompare(b.path)) }
}
