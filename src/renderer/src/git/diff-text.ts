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
import { show, t } from '../i18n'
import { shortId } from './log-text'

/** The same short id as the history shows; the name stays for the tab titles. */
export const shortCommit = shortId

const megabytes = maxDiffBytes / 1024 / 1024

function refusalText(reason: DiffRefusal): string {
  switch (reason) {
    case 'binary':
      return t('git.diff.refusal.binary')
    case 'not-utf8':
      return t('git.diff.refusal.notUtf8')
    case 'too-large':
      return t('git.diff.refusal.tooLarge', { megabytes, lines: maxDiffLines })
    case 'lfs':
      return t('git.diff.refusal.lfs')
    case 'submodule':
      return t('git.diff.refusal.submodule')
    case 'nested':
      return t('git.diff.refusal.nested')
    case 'not-a-file':
      return t('git.diff.refusal.notAFile')
    case 'no-access':
      return t('git.diff.refusal.noAccess')
  }
}

function lineEndingText(ending: LineEnding): string {
  switch (ending) {
    case 'lf':
      return 'LF'
    case 'crlf':
      return 'CRLF'
    case 'cr':
      return 'CR'
    case 'mixed':
      return t('git.diff.lineEnding.mixed')
  }
}

export function noteText(note: DiffNote): string {
  switch (note.kind) {
    case 'conflict':
      return t('git.diff.note.conflict')
    case 'line-endings':
      return t('git.diff.note.lineEndings', {
        before: lineEndingText(note.before),
        after: lineEndingText(note.after),
      })
    case 'byte-order-mark':
      return note.added ? t('git.diff.note.bomAdded') : t('git.diff.note.bomRemoved')
    case 'mode':
      return note.executable ? t('git.diff.note.executable') : t('git.diff.note.notExecutable')
    case 'link':
      return t('git.diff.note.link')
    case 'merge':
      return t('git.diff.note.merge')
    case 'first-commit':
      return t('git.diff.note.firstCommit')
  }
}

/** The headings of the two sides. */
export function sideTitles(request: DiffRequest, result: DiffResult | null): [string, string] {
  const commit = request.kind === 'commit' ? shortCommit(request.commit) : null
  let before = commit === null ? t('git.diff.lastCommit') : t('git.diff.beforeCommit', { commit })
  let after = commit === null ? t('git.diff.onDisk') : t('git.diff.atCommit', { commit })
  if (request.kind === 'unsaved') {
    before = t('git.diff.onDisk')
    after = t('git.diff.inEditor')
  }
  if (result?.kind === 'compared') {
    if (result.before === null) before = t('git.diff.sideMissing', { title: before })
    if (result.after === null) {
      after =
        result.before === null
          ? t('git.diff.sideMissing', { title: after })
          : t('git.diff.sideDeleted', { title: after })
    }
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
  if (result === null) return t('git.diff.loading')
  switch (result.kind) {
    case 'unchanged':
      return request.kind === 'commit'
        ? t('git.diff.unchangedByCommit')
        : t('git.diff.unchangedNow')
    case 'refused':
      return refusalText(result.reason)
    case 'failed':
      return t('git.diff.failed', { detail: show(result.detail) })
    case 'compared': {
      const { before, after } = result
      if (before === null && after === null) return t('git.diff.neither')
      if (before === after) {
        return renamed ? t('git.diff.sameRenamed') : t('git.diff.same')
      }
      // Nothing on one side and an empty file on the other.
      return (before ?? '') === (after ?? '') ? t('git.diff.empty') : null
    }
  }
}
