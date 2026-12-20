import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { moveFilter, placeAfterDrop, slotAt, type Box } from '../../src/renderer/src/jira/filter-order'
import { useJiraStore } from '../../src/renderer/src/stores/jira'
import { allFilterId, defaultJiraView, type JiraFilter, type JiraView } from '../../src/shared/jira'

const filter = (id: string): JiraFilter => ({
  ...(defaultJiraView().filters[0] as JiraFilter),
  id,
  name: id,
})
const ids = (filters: readonly JiraFilter[]): string[] => filters.map(({ id }) => id)
const row = ['all', 'a', 'b', 'c'].map(filter)

describe('moving a filter in the row', () => {
  it('moves it forward and backward, `to` being its place afterwards', () => {
    expect(ids(moveFilter(row, 'c', 1))).toEqual(['all', 'c', 'a', 'b'])
    expect(ids(moveFilter(row, 'a', 3))).toEqual(['all', 'b', 'c', 'a'])
    expect(ids(moveFilter(row, 'a', 2))).toEqual(['all', 'b', 'a', 'c'])
  })

  it('stops at the ends of the row', () => {
    expect(ids(moveFilter(row, 'a', 99))).toEqual(['all', 'b', 'c', 'a'])
    expect(ids(moveFilter(row, 'c', -5))).toEqual(['all', 'c', 'a', 'b'])
  })

  it('leaves "Alle" in front, as mover and as target', () => {
    expect(ids(moveFilter(row, allFilterId, 2))).toEqual(['all', 'a', 'b', 'c'])
    expect(ids(moveFilter(row, 'a', 0))).toEqual(['all', 'a', 'b', 'c'])
    expect(ids(moveFilter(row, 'c', 0))).toEqual(['all', 'c', 'a', 'b'])
  })

  it('changes nothing for the place it has, or for an unknown id, and does not mutate', () => {
    const before = ids(row)
    expect(moveFilter(row, 'b', 2)).toBe(row)
    expect(moveFilter(row, 'zzz', 1)).toBe(row)
    expect(ids(row)).toEqual(before)
  })
})

describe('where a dragged filter would land', () => {
  // Two rows of chips, 50 wide and 20 high, 10 apart: [all a b] over [c d].
  const box = (column: number, line: number): Box => ({
    left: column * 60,
    top: line * 30,
    right: column * 60 + 50,
    bottom: line * 30 + 20,
  })
  const boxes = [box(0, 0), box(1, 0), box(2, 0), box(0, 1), box(1, 1)]

  it('puts it before a chip when the pointer is on its left half, after it on the right half', () => {
    expect(slotAt(boxes, 130, 10, 1)).toBe(2)
    expect(slotAt(boxes, 150, 10, 1)).toBe(3)
    expect(slotAt(boxes, 70, 40, 1)).toBe(4)
    expect(slotAt(boxes, 100, 40, 1)).toBe(5)
  })

  it('finds the nearest chip in the gaps and outside the row', () => {
    expect(slotAt(boxes, 117, 10, 1)).toBe(2) // in the gap, nearer to the third chip
    expect(slotAt(boxes, 400, 10, 1)).toBe(3) // right of the first line: after its last chip
    expect(slotAt(boxes, 100, 200, 1)).toBe(5) // far below: after the last chip
    expect(slotAt(boxes, 5, 40, 1)).toBe(3) // left of the second line: before its first chip
  })

  it('never goes before the first place that may be used', () => {
    expect(slotAt(boxes, 5, 10, 1)).toBe(1)
    expect(slotAt(boxes, -100, -100, 1)).toBe(1)
  })

  it('turns a slot into the place afterwards', () => {
    // Moving forward, the filter's own place falls away; moving backward it does not.
    expect(placeAfterDrop(1, 4)).toBe(3)
    expect(placeAfterDrop(3, 1)).toBe(1)
    expect(placeAfterDrop(2, 2)).toBe(2)
    expect(placeAfterDrop(2, 3)).toBe(2)
  })
})

describe('moving a filter in the store', () => {
  const setView = vi.fn(async (_projectId: string, view: JiraView) => view)
  let jira: ReturnType<typeof useJiraStore>

  beforeEach(async () => {
    setActivePinia(createPinia())
    setView.mockClear()
    vi.stubGlobal('window', {
      endurance: {
        jira: {
          setView,
          status: async () => ({ signedIn: true, site: 'mock.atlassian.net', email: 'me@example.com' }),
          projectKey: async () => 'IDE',
          view: async (): Promise<JiraView> => ({
            collapsed: ['IDE-1'],
            filters: row.map((each) => ({ ...each })),
            activeFilter: 'b',
          }),
          issues: async () => ({ ok: true, issues: [], doneChildren: {}, truncated: false }),
          statuses: async () => [],
        },
      },
    })
    jira = useJiraStore()
    await jira.load('p1')
  })

  it('keeps the new order through the view of the project', async () => {
    await jira.moveFilter('p1', 'c', 1)

    expect(ids(jira.view.filters)).toEqual(['all', 'c', 'a', 'b'])
    expect(setView).toHaveBeenCalledTimes(1)
    expect(setView.mock.calls[0]?.[0]).toBe('p1')
    expect(ids(setView.mock.calls[0]?.[1].filters ?? [])).toEqual(['all', 'c', 'a', 'b'])
    expect(jira.view.collapsed).toEqual(['IDE-1'])
  })

  it('keeps the filter in use in use, whichever one moved', async () => {
    await jira.moveFilter('p1', 'b', 1)
    expect(jira.view.activeFilter).toBe('b')
    expect(jira.activeFilter.id).toBe('b')

    await jira.moveFilter('p1', 'a', 3)
    expect(jira.view.activeFilter).toBe('b')
    expect(ids(jira.view.filters)).toEqual(['all', 'b', 'c', 'a'])
  })

  it('does not save when nothing moves', async () => {
    await jira.moveFilter('p1', allFilterId, 2)
    await jira.moveFilter('p1', 'a', 0)
    await jira.moveFilter('p1', 'a', 1)

    expect(setView).not.toHaveBeenCalled()
    expect(ids(jira.view.filters)).toEqual(['all', 'a', 'b', 'c'])
  })
})
