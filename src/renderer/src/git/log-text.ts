/** How the history is written in the UI. */
import type { CommitFile, LogCommit, LogPage, LogRef } from '../../../shared/git-log'
import { t } from '../i18n'
import { changeWord } from './change-text'
import { dayAndTime, dayOnly, relative } from './formats'

/** What the design shows of an id. */
export const shortId = (id: string): string => id.slice(0, 7)

/** A time in seconds since 1970, as date and hour. */
export const timeText = (time: number): string => dayAndTime().format(new Date(time * 1000))

/**
 * The time of a commit as the list shows it: "gerade eben", "vor 5 Minuten", "vor 3 Stunden",
 * "gestern", "vor 4 Tagen", and from a week on the date. `time` is in seconds since 1970, `now`
 * in milliseconds (`Date.now()`).
 */
export function relativeTimeText(time: number, now: number): string {
  const seconds = Math.floor(now / 1000 - time)
  // A clock that is a little ahead must not give "in 2 Minuten".
  if (seconds < 60) return t('git.log.justNow')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return relative().format(-minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return relative().format(-hours, 'hour')
  const days = Math.floor(hours / 24)
  if (days < 7) return relative().format(-days, 'day')
  return dayOnly().format(new Date(time * 1000))
}

/** What is known of a branch besides its commits. */
export type LogInfo = Omit<LogPage, 'kind' | 'commits' | 'hasMore'>

/** The commit's own subject, or a stand-in for a message that is empty. */
export const subjectOf = (commit: LogCommit): string =>
  commit.subject === '' ? t('git.log.noSubject') : commit.subject

/** Pushed or not, in words, where it is known. */
export function pushWord(commit: LogCommit, info: LogInfo): string | null {
  if (!info.marked) return null
  return commit.unpushed ? t('git.log.notPushed') : t('git.log.pushed')
}

/** The name of a commit for a screen reader. */
export function commitLabel(commit: LogCommit, info: LogInfo): string {
  return [
    subjectOf(commit),
    shortId(commit.id),
    commit.parents > 1 ? t('git.log.mergeCommit') : null,
    pushWord(commit, info),
    ...commit.refs.map(refWord),
  ]
    .filter((part) => part !== null)
    .join(', ')
}

/** Who made a commit and when, for the description of its row: the row's name holds the rest. */
export const commitWhen = (commit: LogCommit): string =>
  `${commit.author}, ${timeText(commit.time)}`

/** What the mouse shows for a commit: the whole subject, who and when, and the id. */
export const commitHint = (commit: LogCommit): string =>
  `${subjectOf(commit)}\n${commitWhen(commit)}\n${commit.id}`

/** The right side of the header: the branch and where it stands towards the server. */
export function headerText(info: LogInfo): string {
  if (info.branch === null) return t('git.log.headerDetached', { id: shortId(info.head) })
  switch (info.upstream.kind) {
    case 'none':
      return t('git.log.headerNoUpstream', { branch: info.branch })
    case 'gone':
      return t('git.log.headerUpstreamGone', { branch: info.branch, upstream: info.upstream.name })
    case 'tracking':
      if (info.ahead === null) return info.branch
      return info.ahead === 0
        ? t('git.log.headerNothingAhead', { branch: info.branch })
        : t('git.log.headerAhead', { branch: info.branch, ahead: info.ahead })
  }
}

/** The line under the list: what the dots mean, or why they cannot be told. */
export function noteText(info: LogInfo): string {
  const unknown = t('git.log.pushedUnknown')
  if (info.branch === null) return t('git.log.noteDetached', { unknown })
  switch (info.upstream.kind) {
    case 'none':
      return t('git.log.noteNoUpstream', { unknown })
    case 'gone':
      return t('git.log.noteUpstreamGone', { upstream: info.upstream.name, unknown })
    case 'tracking':
      return info.marked ? t('git.log.noteFilledDots') : t('git.log.noteTooMany')
  }
}

export const fileWord = (kind: CommitFile['kind']): string =>
  changeWord({ path: '', originalPath: null, kind, repository: null })

/** A ref as its label shows it: "HEAD → main" for the branch HEAD is on, otherwise the name. */
export const refText = (ref: LogRef): string =>
  ref.kind === 'branch' && ref.head ? `HEAD → ${ref.name}` : ref.name

/** What a ref is, in words: the label tells it by colour and icon, this tells it to everyone. */
export function refWord(ref: LogRef): string {
  switch (ref.kind) {
    case 'tag':
      return t('git.ref.tag', { name: ref.name })
    case 'remote':
      return t('git.ref.remote', { name: ref.name })
    case 'detached':
      return t('git.ref.detached')
    case 'branch':
      return ref.head
        ? t('git.ref.currentBranch', { name: ref.name })
        : t('git.ref.branch', { name: ref.name })
  }
}

/** The tooltip over the labels of a commit: all of them, one per line. */
export const refsHint = (refs: readonly LogRef[]): string => refs.map(refWord).join('\n')

/** The labels to draw, up to `limit` (all if undefined), and how many are left out. */
export function splitRefs(
  refs: readonly LogRef[],
  limit: number | undefined,
): { shown: LogRef[]; hidden: number } {
  const shown = limit === undefined ? [...refs] : refs.slice(0, limit)
  return { shown, hidden: refs.length - shown.length }
}
