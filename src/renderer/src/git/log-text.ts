/** How the history is written in the UI. */
import type { CommitFile, LogCommit, LogPage, LogRef } from '../../../shared/git-log'
import { changeWord } from './change-text'

/** What the design shows of an id. */
export const shortId = (id: string): string => id.slice(0, 7)

const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' })

/** A time in seconds since 1970, as date and hour. */
export const timeText = (time: number): string => dateFormat.format(new Date(time * 1000))

const dayFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' })
const relativeFormat = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })

/**
 * The time of a commit as the list shows it: "gerade eben", "vor 5 Minuten", "vor 3 Stunden",
 * "gestern", "vor 4 Tagen", and from a week on the date. `time` is in seconds since 1970, `now`
 * in milliseconds (`Date.now()`).
 */
export function relativeTimeText(time: number, now: number): string {
  const seconds = Math.floor(now / 1000 - time)
  // A clock that is a little ahead must not give "in 2 Minuten".
  if (seconds < 60) return 'gerade eben'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return relativeFormat.format(-minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return relativeFormat.format(-hours, 'hour')
  const days = Math.floor(hours / 24)
  if (days < 7) return relativeFormat.format(-days, 'day')
  return dayFormat.format(new Date(time * 1000))
}

/** What is known of a branch besides its commits. */
export type LogInfo = Omit<LogPage, 'kind' | 'commits' | 'hasMore'>

/** The commit's own subject, or a stand-in for a message that is empty. */
export const subjectOf = (commit: LogCommit): string =>
  commit.subject === '' ? '(ohne Beschreibung)' : commit.subject

/** Pushed or not, in words, where it is known. */
export function pushWord(commit: LogCommit, info: LogInfo): string | null {
  if (!info.marked) return null
  return commit.unpushed ? 'noch nicht gepusht' : 'gepusht'
}

/** The name of a commit for a screen reader. */
export function commitLabel(commit: LogCommit, info: LogInfo): string {
  return [
    subjectOf(commit),
    shortId(commit.id),
    commit.parents > 1 ? 'Merge-Commit' : null,
    pushWord(commit, info),
    ...commit.refs.map(refWord),
  ]
    .filter((part) => part !== null)
    .join(', ')
}

/** What the mouse shows for a commit: the whole subject, who and when, and the id. */
export const commitHint = (commit: LogCommit): string =>
  `${subjectOf(commit)}\n${commit.author}, ${timeText(commit.time)}\n${commit.id}`

/** The right side of the header: the branch and where it stands towards the server. */
export function headerText(info: LogInfo): string {
  if (info.branch === null) return `Kein Zweig · ${shortId(info.head)}`
  switch (info.upstream.kind) {
    case 'none':
      return `${info.branch} · ohne Gegenstück`
    case 'gone':
      return `${info.branch} · ${info.upstream.name} fehlt`
    case 'tracking':
      if (info.ahead === null) return info.branch
      return `${info.branch} · ${info.ahead === 0 ? 'nichts voraus' : `${info.ahead} voraus`}`
  }
}

/** The line under the list: what the dots mean, or why they cannot be told. */
export function noteText(info: LogInfo): string {
  const unknown = 'Ob Commits gepusht sind, lässt sich nicht sagen.'
  if (info.branch === null) return `Kein Zweig ausgecheckt. ${unknown}`
  switch (info.upstream.kind) {
    case 'none':
      return `Dieser Zweig hat kein Gegenstück auf dem Server. ${unknown}`
    case 'gone':
      return `${info.upstream.name} gibt es nicht mehr. ${unknown}`
    case 'tracking':
      return info.marked
        ? 'Gefüllte Punkte sind noch nicht gepusht.'
        : 'So viele Commits sind noch nicht gepusht, dass sie nicht einzeln markiert werden.'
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
      return `Tag ${ref.name}`
    case 'remote':
      return `Remote-Branch ${ref.name}`
    case 'detached':
      return 'HEAD ohne Branch'
    case 'branch':
      return ref.head ? `Aktueller Branch ${ref.name}` : `Branch ${ref.name}`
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
