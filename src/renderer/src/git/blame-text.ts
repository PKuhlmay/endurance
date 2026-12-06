/** How the blame column is written (IDE-84). */
import type { BlameCommit } from '../../../shared/git-blame'
import { shortId, timeText } from './log-text'

const dayFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })

/** What the column shows at the first line of a commit: the day and the author. */
export const blameText = (commit: BlameCommit): string =>
  `${dayFormat.format(new Date(commit.time * 1000))} ${commit.author}`

/** The tooltip: short id, author, date with time, and the first line of the message. */
export const blameHint = (commit: BlameCommit): string =>
  `${shortId(commit.id)} · ${commit.author} · ${timeText(commit.time)}\n${commit.summary}`

/** What screen readers hear for an entry. */
export const blameLabel = (commit: BlameCommit): string =>
  `Blame: ${commit.author}, ${timeText(commit.time)}, Commit ${shortId(commit.id)}: ${commit.summary}`
