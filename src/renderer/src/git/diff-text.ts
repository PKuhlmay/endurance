/** What the comparison view says. */
import type { LineEnding } from '../../../shared/editor'
import {
  maxDiffBytes,
  maxDiffLines,
  type DiffNote,
  type DiffRefusal,
  type DiffRequest,
  type DiffResult,
} from '../../../shared/git-diff'

export const shortCommit = (commit: string): string => commit.slice(0, 7)

const megabytes = maxDiffBytes / 1024 / 1024

const refusals: Record<DiffRefusal, string> = {
  binary: 'Das ist eine Binärdatei. Endurance vergleicht nur Text.',
  'not-utf8':
    'Eine der beiden Fassungen ist nicht in UTF-8 gespeichert. Endurance zeigt sie nicht, damit nichts verfälscht erscheint.',
  'too-large': `Diese Datei ist zu groß für den Vergleich: Eine Fassung hat mehr als ${megabytes} MB oder mehr als ${maxDiffLines.toLocaleString('de-DE')} Zeilen.`,
  lfs: 'Diese Datei liegt in Git LFS. Endurance vergleicht ihren Inhalt nicht.',
  submodule: 'Das ist ein Untermodul. Endurance vergleicht seinen Inhalt nicht.',
  nested: 'Dieser Ordner ist ein eigenes Git-Repository. Sein Inhalt wird hier nicht verglichen.',
  'not-a-file': 'Das ist keine normale Datei.',
  'no-access': 'Kein Zugriff auf diese Datei: Sie ist nicht lesbar oder liegt außerhalb des Projekts.',
}

const lineEndings: Record<LineEnding, string> = {
  lf: 'LF',
  crlf: 'CRLF',
  cr: 'CR',
  mixed: 'gemischt',
}

export function noteText(note: DiffNote): string {
  switch (note.kind) {
    case 'conflict':
      return 'Ungelöster Konflikt. Links steht der letzte Commit, rechts die Datei, wie sie jetzt auf der Platte liegt.'
    case 'line-endings':
      return `Zeilenenden: vorher ${lineEndings[note.before]}, nachher ${lineEndings[note.after]}.`
    case 'byte-order-mark':
      return note.added
        ? 'Am Anfang der Datei steht jetzt eine Byte-Reihenfolge-Markierung (BOM).'
        : 'Die Byte-Reihenfolge-Markierung (BOM) am Anfang der Datei ist weg.'
    case 'mode':
      return note.executable
        ? 'Die Datei ist jetzt ausführbar.'
        : 'Die Datei ist nicht mehr ausführbar.'
    case 'link':
      return 'Symbolischer Verweis: Verglichen wird, wohin er zeigt.'
    case 'merge':
      return 'Merge-Commit: verglichen mit seinem ersten Vorgänger.'
    case 'first-commit':
      return 'Der erste Commit: Davor gab es nichts.'
  }
}

/** The headings of the two sides. */
export function sideTitles(request: DiffRequest, result: DiffResult | null): [string, string] {
  const commit = request.kind === 'commit' ? shortCommit(request.commit) : null
  let before = commit === null ? 'Letzter Commit' : `Vor Commit ${commit}`
  let after = commit === null ? 'Auf der Platte' : `Commit ${commit}`
  if (result?.kind === 'compared') {
    if (result.before === null) before += ': gibt es nicht'
    if (result.after === null) after += result.before === null ? ': gibt es nicht' : ': gelöscht'
  }
  return [before, after]
}

/**
 * What to say instead of showing the two sides, or null if there is something to show.
 * `renamed` says whether the file had another name before.
 */
export function insteadOfSides(
  request: DiffRequest,
  result: DiffResult | null,
  renamed: boolean,
): string | null {
  if (result === null) return 'Vergleich wird geladen …'
  switch (result.kind) {
    case 'unchanged':
      return request.kind === 'commit'
        ? 'Dieser Commit hat die Datei nicht geändert.'
        : 'Hier gibt es keine Änderung mehr, zum Beispiel nach einem Commit oder Verwerfen.'
    case 'refused':
      return refusals[result.reason]
    case 'failed':
      return `Der Vergleich ist nicht möglich.\n${result.detail}`
    case 'compared': {
      const { before, after } = result
      if (before === null && after === null) {
        return 'Diese Datei gibt es weder im letzten Commit noch auf der Platte.'
      }
      if (before === after) {
        return renamed
          ? 'Kein Unterschied im Inhalt. Die Datei wurde umbenannt.'
          : 'Kein Unterschied im Inhalt.'
      }
      // Nothing on one side and an empty file on the other.
      return (before ?? '') === (after ?? '') ? 'Die Datei ist leer.' : null
    }
  }
}
