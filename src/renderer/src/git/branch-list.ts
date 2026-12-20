/** The list of branches as the picker shows it, and what it says when something fails. */
import {
  maxShownBranches,
  type BranchChangeResult,
  type BranchListing,
} from '../../../shared/git-branches'
import { t } from '../i18n'
import { nameOf } from './change-text'

/** What the picker can switch to. */
export type BranchChoice =
  | { kind: 'local'; name: string }
  | { kind: 'remote'; remote: string; name: string }

export interface BranchEntry {
  /** Unique in the list, and usable as an element id. */
  id: string
  choice: BranchChoice
  /** What the row says, and what the filter looks at. */
  label: string
  /** The branch that is checked out. */
  current: boolean
  /** The folder of the other working tree that has it checked out. */
  elsewhere: string | null
}

type Listed = Extract<BranchListing, { ok: true }>

/** Local branches first, then those of remotes that have no local branch yet. */
export function entriesOf(listing: Listed): BranchEntry[] {
  const local = listing.local.map(
    ({ name, current, elsewhere }, index): BranchEntry => ({
      id: `branch-local-${index}`,
      choice: { kind: 'local', name },
      label: name,
      current,
      elsewhere,
    }),
  )
  const remote = listing.remote.map(
    ({ remote: from, name }, index): BranchEntry => ({
      id: `branch-remote-${index}`,
      choice: { kind: 'remote', remote: from, name },
      label: `${from}/${name}`,
      current: false,
      elsewhere: null,
    }),
  )
  return [...local, ...remote]
}

/**
 * The entries that contain every word of the query, in any case; at most `maxShownBranches`.
 * `total` counts all that match.
 */
export function filterBranches(
  entries: readonly BranchEntry[],
  query: string,
): { shown: BranchEntry[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = entries.filter((entry) => {
    const label = entry.label.toLowerCase()
    return words.every((word) => label.includes(word))
  })
  return { shown: found.slice(0, maxShownBranches), total: found.length }
}

type Failure = Extract<BranchChangeResult, { ok: false }>

/** Says why a switch or a new branch did not work, for `target`. git's own words stay as they are. */
export function failureText(failure: Failure, target: string): string {
  switch (failure.reason) {
    case 'invalid':
      return failure.detail
    case 'gone':
      return t('git.branch.gone', { target })
    case 'elsewhere':
      return t('git.branch.elsewhere', { target, folder: nameOf(failure.folder) })
    case 'unavailable':
      return t('git.branch.cancelled')
    case 'git':
      return failure.switched
        ? t('git.branch.switchedButGit', { target, detail: failure.detail })
        : failure.detail
  }
}
