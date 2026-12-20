/** What the window "Zweige und Kopien" says about disk space: values, rows, sums and the age. */
import type { Worktree } from '../../../shared/git-worktrees'
import type { WorktreeSize } from '../../../shared/git-worktree-sizes'
import { t } from '../i18n'
import { oneDecimal, wholeNumber } from './formats'
import { worktreesOfRow, type WorktreeRow } from './worktree-list'

/** Decimal units, as the Finder counts them: "812 KB", "12,4 MB", "8,6 GB". */
export function formatSize(bytes: number): string {
  const kilo = bytes / 1000
  if (kilo < 1000) return `${wholeNumber().format(Math.round(kilo))} KB`
  const mega = kilo / 1000
  if (mega < 1000) return `${oneDecimal().format(mega)} MB`
  const giga = mega / 1000
  if (giga < 1000) return `${oneDecimal().format(giga)} GB`
  return `${oneDecimal().format(giga / 1000)} TB`
}

/** "gerade eben", "vor 2 Min.", "vor 3 Std.", "vor 2 Tg.". */
export function ageText(measuredAt: number, now: number): string {
  const minutes = Math.floor(Math.max(now - measuredAt, 0) / 60_000)
  if (minutes < 1) return t('git.size.ageJustNow')
  if (minutes < 60) return t('git.size.ageMinutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('git.size.ageHours', { count: hours })
  return t('git.size.ageDays', { count: Math.floor(hours / 24) })
}

/** What a row has to say about its space. */
export type SizeCell =
  | { kind: 'pending' }
  | { kind: 'size'; bytes: number; /** Members of a group that could not be measured. */ without: number }
  | { kind: 'missing' }
  | { kind: 'timeout' }
  | { kind: 'unavailable' }
  | { kind: 'unverified' }

/**
 * The space of a row: a worktree's own, or for a group the sum of its members. A group waits
 * until all its members have a value; the ones that are missing are left out of the sum.
 */
export function sizeOfRow(
  row: WorktreeRow,
  sizes: Readonly<Record<string, WorktreeSize>>,
): SizeCell {
  const members = worktreesOfRow(row)
  const values = members.map((member) => sizes[member.folder])
  if (values.some((value) => value === undefined)) return { kind: 'pending' }
  if (row.kind === 'worktree') {
    const [value] = values
    if (typeof value === 'number') return { kind: 'size', bytes: value, without: 0 }
    return {
      kind:
        value === 'timeout' || value === 'unavailable' || value === 'unverified' ? value : 'missing',
    }
  }
  const counted = values.filter((value): value is number => typeof value === 'number')
  if (counted.length === 0) return { kind: 'missing' }
  return {
    kind: 'size',
    bytes: counted.reduce((sum, bytes) => sum + bytes, 0),
    without: values.length - counted.length,
  }
}

/** The text of a cell as the row prints it. */
export function cellText(cell: SizeCell): string {
  switch (cell.kind) {
    case 'pending':
      return t('git.size.pending')
    case 'missing':
      return t('git.size.missing')
    case 'timeout':
      return t('git.size.timeout')
    case 'unavailable':
      return t('git.size.unavailable')
    case 'unverified':
      return t('git.size.unverified')
    case 'size':
      return formatSize(cell.bytes)
  }
}

/** How full the bar of a row is, from 0 to 1, against the biggest row. */
export function barFraction(cell: SizeCell, largest: number): number {
  if (cell.kind !== 'size' || largest <= 0) return 0
  return Math.min(cell.bytes / largest, 1)
}

export const largestOf = (cells: readonly SizeCell[]): number =>
  cells.reduce((largest, cell) => (cell.kind === 'size' ? Math.max(largest, cell.bytes) : largest), 0)

/** The sum of all worktrees; null while one of them has no value. */
export function totalSize(
  worktrees: readonly Worktree[],
  sizes: Readonly<Record<string, WorktreeSize>>,
): { bytes: number; without: number } | null {
  const values = worktrees.map((worktree) => sizes[worktree.folder])
  if (values.length === 0 || values.some((value) => value === undefined)) return null
  const counted = values.filter((value): value is number => typeof value === 'number')
  return {
    bytes: counted.reduce((sum, bytes) => sum + bytes, 0),
    without: values.length - counted.length,
  }
}

/** "8,6 GB belegt", with "(ohne 1 Kopie)" if some could not be measured. */
export function totalText(total: { bytes: number; without: number }): string {
  const size = formatSize(total.bytes)
  return total.without === 0
    ? t('git.size.total', { size })
    : t('git.size.totalWithout', { size, count: total.without })
}
