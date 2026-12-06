import type { JiraFilter, JiraIssue } from './jira'

/** A row of the tree with what hangs below it. */
export interface JiraNode {
  issue: JiraIssue
  /**
   * An epic that the filter holds back but whose children it lets through: shown as a plain
   * group row with its name, without badge and progress.
   */
  plain: boolean
  /** Of an epic: its children that are done, and all of them. */
  progress: { done: number; total: number } | null
  children: JiraNode[]
}

export interface JiraTree {
  epics: JiraNode[]
  /** What belongs to no epic, or to an epic that is not listed. */
  loose: JiraNode[]
}

/** The rows as they are shown, one under the other. */
export interface JiraRow {
  /** Key of the ticket; `jiraLooseId` for the group of tickets without an epic. */
  id: string
  /** 1 for the top, then one more per step in. */
  level: number
  node: JiraNode | null
  /** Whether it has children, and then whether they are shown. */
  expandable: boolean
  expanded: boolean
}

export const jiraLooseId = '__loose__'

const number = (key: string): number => Number(/(\d+)$/.exec(key)?.[1] ?? 0)
const byKey = (a: JiraIssue, b: JiraIssue): number => number(a.key) - number(b.key)

/**
 * The tickets as a tree, epic, then story, task or bug, then subtask, cut down to what the
 * filter and the search let through. A ticket that stays out is still shown if something below
 * it stays in; an epic then becomes a plain group row.
 */
export function buildJiraTree(
  issues: readonly JiraIssue[],
  doneChildren: Readonly<Record<string, number>>,
  filter: JiraFilter,
  search: string,
): JiraTree {
  const known = new Map(issues.map((issue) => [issue.key, issue]))
  const childrenOf = new Map<string, JiraIssue[]>()
  const loose: JiraIssue[] = []
  for (const issue of [...issues].sort(byKey)) {
    const parent = issue.kind === 'epic' || issue.parent === null ? undefined : known.get(issue.parent)
    if (parent) childrenOf.set(parent.key, [...(childrenOf.get(parent.key) ?? []), issue])
    else if (issue.kind !== 'epic') loose.push(issue)
  }

  const epicOf = (issue: JiraIssue): JiraIssue | undefined => {
    if (issue.kind === 'epic') return issue
    const parent = issue.parent === null ? undefined : known.get(issue.parent)
    return parent && parent.key !== issue.key ? epicOf(parent) : undefined
  }
  const text = search.trim().toLowerCase()
  const matches = (issue: JiraIssue): boolean => {
    // Every criterion keeps what is in its selection, or with "exclude" what is not; an empty
    // selection restricts nothing either way.
    if (filter.kinds.length > 0 && filter.kinds.includes(issue.kind) === filter.excludeKinds) {
      return false
    }
    if (
      filter.statuses.length > 0 &&
      filter.statuses.includes(issue.status) === filter.excludeStatuses
    ) {
      return false
    }
    if (filter.epics.length > 0 || filter.withoutEpic) {
      const epic = epicOf(issue)
      const selected =
        (epic !== undefined && filter.epics.includes(epic.key)) ||
        (filter.withoutEpic && epic === undefined)
      if (selected === filter.excludeEpics) return false
    }
    return text === '' || `${issue.key} ${issue.summary}`.toLowerCase().includes(text)
  }

  const node = (issue: JiraIssue): JiraNode | null => {
    const children = (childrenOf.get(issue.key) ?? [])
      .map(node)
      .filter((child): child is JiraNode => child !== null)
    const matching = matches(issue)
    if (!matching && children.length === 0) return null
    if (issue.kind !== 'epic') return { issue, plain: false, progress: null, children }
    const done = doneChildren[issue.key] ?? 0
    const total = done + (childrenOf.get(issue.key) ?? []).length
    return matching
      ? { issue, plain: false, progress: { done, total }, children }
      : { issue, plain: true, progress: null, children }
  }

  const present = (list: JiraIssue[]): JiraNode[] =>
    list.map(node).filter((each): each is JiraNode => each !== null)
  return {
    epics: present(issues.filter((issue) => issue.kind === 'epic').sort(byKey)),
    loose: present(loose),
  }
}

/** How many tickets the tree shows; the plain group rows are not tickets of the result. */
export function countJiraTickets(tree: JiraTree): number {
  const count = (nodes: JiraNode[]): number =>
    nodes.reduce((sum, each) => sum + (each.plain ? 0 : 1) + count(each.children), 0)
  return count(tree.epics) + count(tree.loose)
}

/** The rows to show: the tree in order, without what is below a folded row. */
export function jiraRows(tree: JiraTree, collapsed: ReadonlySet<string>): JiraRow[] {
  const rows: JiraRow[] = []
  const walk = (nodes: JiraNode[], level: number): void => {
    for (const each of nodes) {
      const expanded = !collapsed.has(each.issue.key)
      rows.push({
        id: each.issue.key,
        level,
        node: each,
        expandable: each.children.length > 0,
        expanded: each.children.length > 0 && expanded,
      })
      if (expanded) walk(each.children, level + 1)
    }
  }
  walk(tree.epics, 1)
  if (tree.loose.length > 0) {
    const expanded = !collapsed.has(jiraLooseId)
    rows.push({ id: jiraLooseId, level: 1, node: null, expandable: true, expanded })
    if (expanded) walk(tree.loose, 2)
  }
  return rows
}
