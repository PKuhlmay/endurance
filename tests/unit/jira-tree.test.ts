import { describe, expect, it } from 'vitest'
import {
  allFilterId,
  defaultJiraView,
  type JiraFilter,
  type JiraIssue,
  type JiraKind,
} from '../../src/shared/jira'
import {
  buildJiraTree,
  countJiraTickets,
  jiraLooseId,
  jiraRows,
  type JiraNode,
} from '../../src/shared/jira-tree'

const issue = (
  key: string,
  kind: JiraKind,
  parent: string | null = null,
  status = 'Offen',
  summary = `Ticket ${key}`,
): JiraIssue => ({
  key,
  summary,
  type: kind,
  kind,
  status,
  statusCategory: status === 'In Arbeit' ? 'indeterminate' : 'new',
  parent,
  description: '',
})

const filters = defaultJiraView().filters
const all = filters.find(({ id }) => id === allFilterId) as JiraFilter
const noEpics = filters.find(({ id }) => id === 'no-epics') as JiraFilter
const only = (criteria: Partial<JiraFilter>): JiraFilter => ({ ...all, id: 'x', ...criteria })

/** The keys of a node and everything below it, indented by depth, plain rows in brackets. */
const outline = (nodes: JiraNode[], depth = 0): string[] =>
  nodes.flatMap((node) => [
    `${'  '.repeat(depth)}${node.plain ? `[${node.issue.key}]` : node.issue.key}`,
    ...outline(node.children, depth + 1),
  ])

const issues = [
  issue('IDE-1', 'epic'),
  issue('IDE-2', 'story', 'IDE-1', 'In Arbeit'),
  issue('IDE-3', 'subtask', 'IDE-2'),
  issue('IDE-4', 'bug', 'IDE-1'),
  issue('IDE-5', 'task'),
  issue('IDE-6', 'epic'),
]

describe('the tree of tickets', () => {
  it('puts the children under their epic and the subtasks under their story', () => {
    const tree = buildJiraTree(issues, {}, all, '')

    expect(outline(tree.epics)).toEqual(['IDE-1', '  IDE-2', '    IDE-3', '  IDE-4', 'IDE-6'])
    expect(outline(tree.loose)).toEqual(['IDE-5'])
  })

  it('counts the children of an epic, the done ones and the open ones', () => {
    const tree = buildJiraTree(issues, { 'IDE-1': 3 }, all, '')

    expect(tree.epics[0]?.progress).toEqual({ done: 3, total: 5 })
    expect(tree.epics[1]?.progress).toEqual({ done: 0, total: 0 })
    expect(tree.epics[0]?.children[0]?.progress).toBeNull()
  })

  it('orders by the number of the key, not by the text', () => {
    const list = [issue('IDE-10', 'task'), issue('IDE-9', 'task'), issue('IDE-100', 'task')]

    expect(outline(buildJiraTree(list, {}, all, '').loose)).toEqual(['IDE-9', 'IDE-10', 'IDE-100'])
  })

  it('keeps a child whose epic is not listed, and a subtask whose story is not, among the loose', () => {
    const list = [issue('IDE-2', 'story', 'IDE-1'), issue('IDE-3', 'subtask', 'IDE-9')]

    const tree = buildJiraTree(list, {}, all, '')

    expect(tree.epics).toEqual([])
    expect(outline(tree.loose)).toEqual(['IDE-2', 'IDE-3'])
  })
})

describe('a filter on the tree', () => {
  it('"Ohne Epics" keeps the children under a plain row with the name of the epic', () => {
    const tree = buildJiraTree(issues, {}, noEpics, '')

    // IDE-6 has no child that stays in, and goes.
    expect(outline(tree.epics)).toEqual(['[IDE-1]', '  IDE-2', '    IDE-3', '  IDE-4'])
    expect(tree.epics[0]?.progress).toBeNull()
    expect(outline(tree.loose)).toEqual(['IDE-5'])
    // The plain row is no ticket of the result.
    expect(countJiraTickets(tree)).toBe(4)
  })

  it('filters by type, and an empty list means all', () => {
    expect(outline(buildJiraTree(issues, {}, only({ kinds: ['bug'] }), '').epics)).toEqual([
      '[IDE-1]',
      '  IDE-4',
    ])
    expect(countJiraTickets(buildJiraTree(issues, {}, only({ kinds: [] }), ''))).toBe(6)
  })

  it('filters by status', () => {
    const tree = buildJiraTree(issues, {}, only({ statuses: ['In Arbeit'] }), '')

    expect(outline(tree.epics)).toEqual(['[IDE-1]', '  IDE-2'])
    expect(tree.loose).toEqual([])
  })

  it('filters by epic, and by "Ohne Epic", alone or together', () => {
    const inOne = buildJiraTree(issues, {}, only({ epics: ['IDE-1'] }), '')
    expect(outline(inOne.epics)).toEqual(['IDE-1', '  IDE-2', '    IDE-3', '  IDE-4'])
    expect(inOne.loose).toEqual([])

    const without = buildJiraTree(issues, {}, only({ withoutEpic: true }), '')
    expect(without.epics).toEqual([])
    expect(outline(without.loose)).toEqual(['IDE-5'])

    const both = buildJiraTree(issues, {}, only({ epics: ['IDE-6'], withoutEpic: true }), '')
    expect(outline(both.epics)).toEqual(['IDE-6'])
    expect(outline(both.loose)).toEqual(['IDE-5'])
  })

  it('excludes by type, and an empty exclusion means all', () => {
    const tree = buildJiraTree(issues, {}, only({ kinds: ['bug', 'epic'], excludeKinds: true }), '')

    // The epics are held back but their children stay: plain rows.
    expect(outline(tree.epics)).toEqual(['[IDE-1]', '  IDE-2', '    IDE-3'])
    expect(outline(tree.loose)).toEqual(['IDE-5'])
    expect(countJiraTickets(buildJiraTree(issues, {}, only({ excludeKinds: true }), ''))).toBe(6)
  })

  it('excludes by status', () => {
    const tree = buildJiraTree(issues, {}, only({ statuses: ['In Arbeit'], excludeStatuses: true }), '')

    // IDE-2 is held back, but its subtask IDE-3 stays in, so IDE-2 stays as a parent.
    expect(outline(tree.epics)).toEqual(['IDE-1', '  IDE-2', '    IDE-3', '  IDE-4', 'IDE-6'])
    expect(outline(tree.loose)).toEqual(['IDE-5'])
    expect(countJiraTickets(tree)).toBe(6)
    expect(
      countJiraTickets(buildJiraTree(issues, {}, only({ excludeStatuses: true }), '')),
    ).toBe(6)
  })

  it('excludes an epic, and "Ohne Epic"', () => {
    const notOne = buildJiraTree(issues, {}, only({ epics: ['IDE-1'], excludeEpics: true }), '')
    expect(outline(notOne.epics)).toEqual(['IDE-6'])
    expect(outline(notOne.loose)).toEqual(['IDE-5'])

    const notWithout = buildJiraTree(issues, {}, only({ withoutEpic: true, excludeEpics: true }), '')
    expect(outline(notWithout.epics)).toEqual(['IDE-1', '  IDE-2', '    IDE-3', '  IDE-4', 'IDE-6'])
    expect(notWithout.loose).toEqual([])

    const notEither = buildJiraTree(
      issues,
      {},
      only({ epics: ['IDE-6'], withoutEpic: true, excludeEpics: true }),
      '',
    )
    expect(outline(notEither.epics)).toEqual(['IDE-1', '  IDE-2', '    IDE-3', '  IDE-4'])
    expect(notEither.loose).toEqual([])

    expect(
      countJiraTickets(buildJiraTree(issues, {}, only({ excludeEpics: true }), '')),
    ).toBe(6)
  })

  it('combines including and excluding criteria with AND', () => {
    const tree = buildJiraTree(
      issues,
      {},
      only({ kinds: ['story', 'bug'], statuses: ['In Arbeit'], excludeStatuses: true }),
      '',
    )

    // Only the bug is a story or bug that is not "In Arbeit".
    expect(outline(tree.epics)).toEqual(['[IDE-1]', '  IDE-4'])
    expect(tree.loose).toEqual([])
  })

  it('searches the key and the title, upper or lower case, on top of the filter', () => {
    const list = [issue('IDE-1', 'epic'), issue('IDE-2', 'story', 'IDE-1', 'Offen', 'Baum bauen')]

    expect(outline(buildJiraTree(list, {}, all, 'baum').epics)).toEqual(['[IDE-1]', '  IDE-2'])
    expect(outline(buildJiraTree(list, {}, all, ' ide-2 ').epics)).toEqual(['[IDE-1]', '  IDE-2'])
    expect(buildJiraTree(list, {}, all, 'zzz')).toEqual({ epics: [], loose: [] })
    expect(buildJiraTree(list, {}, only({ kinds: ['bug'] }), 'baum')).toEqual({
      epics: [],
      loose: [],
    })
  })
})

describe('the rows of the tree', () => {
  const rows = (collapsed: string[]) =>
    jiraRows(buildJiraTree(issues, {}, all, ''), new Set(collapsed)).map(
      ({ id, level, expandable, expanded }) => `${level} ${id} ${expandable ? expanded : '-'}`,
    )

  it('lists everything, with the loose tickets below a group row of their own', () => {
    expect(rows([])).toEqual([
      '1 IDE-1 true',
      '2 IDE-2 true',
      '3 IDE-3 -',
      '2 IDE-4 -',
      '1 IDE-6 -',
      `1 ${jiraLooseId} true`,
      '2 IDE-5 -',
    ])
  })

  it('leaves out what is below a folded row', () => {
    expect(rows(['IDE-1', jiraLooseId])).toEqual(['1 IDE-1 false', '1 IDE-6 -', `1 ${jiraLooseId} false`])
    expect(rows(['IDE-2'])).toContain('2 IDE-2 false')
    expect(rows(['IDE-2'])).not.toContain('3 IDE-3 -')
  })
})
