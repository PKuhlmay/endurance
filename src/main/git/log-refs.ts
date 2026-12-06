/**
 * The refs at a commit, read from `%D` of `git log --decorate=full`: a comma-separated list such
 * as `HEAD -> refs/heads/main, tag: refs/tags/v1.0.0, refs/remotes/origin/main`. With `full`, the
 * names keep their `refs/…` prefix, so a branch called "origin/main" is not mistaken for a remote
 * branch. A ref name cannot contain a space, so ", " is a safe separator even though names may
 * contain commas and slashes.
 */
import { maxLogRefs, type LogRef, type LogRefKind } from '../../shared/git-log'

const maxNameLength = 200

const prefixes = {
  tag: 'refs/tags/',
  branch: 'refs/heads/',
  remote: 'refs/remotes/',
} as const satisfies Record<string, string>

/** After HEAD and its branch (which come first): tags, branches and remote branches. */
const rank: Record<LogRefKind, number> = { detached: 0, tag: 1, branch: 2, remote: 3 }

/** Cuts a name off without splitting a character that is made of two code units. */
function cut(name: string): string {
  if (name.length <= maxNameLength) return name
  return `${name.slice(0, maxNameLength).replace(/[\uD800-\uDBFF]$/, '')}…`
}

/** One entry, without a leading "tag: " or "HEAD -> ". Null for what is not listed. */
function parseOne(entry: string, head: boolean): LogRef | null {
  if (entry.startsWith('tag: ')) {
    const full = entry.slice('tag: '.length)
    return full.startsWith(prefixes.tag)
      ? { kind: 'tag', name: cut(full.slice(prefixes.tag.length)), head: false }
      : null
  }
  if (entry.startsWith(prefixes.branch)) {
    return { kind: 'branch', name: cut(entry.slice(prefixes.branch.length)), head }
  }
  if (entry.startsWith(prefixes.remote)) {
    const name = entry.slice(prefixes.remote.length)
    // "origin/HEAD" only points at another remote branch, which is listed on its own.
    if (name.includes('/') && name.endsWith('/HEAD')) return null
    return { kind: 'remote', name: cut(name), head: false }
  }
  return null
}

export function parseRefs(decoration: string): LogRef[] {
  if (decoration === '') return []
  const refs: LogRef[] = []
  for (const entry of decoration.split(', ')) {
    if (entry === 'HEAD') refs.push({ kind: 'detached', name: 'HEAD', head: true })
    else if (entry.startsWith('HEAD -> ')) {
      const ref = parseOne(entry.slice('HEAD -> '.length), true)
      if (ref?.kind === 'branch') refs.push(ref)
    } else {
      const ref = parseOne(entry, false)
      if (ref) refs.push(ref)
    }
  }
  // `sort` is stable, so refs of the same kind and name keep git's order.
  return refs.sort(byRank).slice(0, maxLogRefs)
}

function byRank(a: LogRef, b: LogRef): number {
  const order = (ref: LogRef): number => (ref.head ? 0 : rank[ref.kind])
  if (order(a) !== order(b)) return order(a) - order(b)
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}
