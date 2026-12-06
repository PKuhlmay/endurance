import { describe, expect, it } from 'vitest'
import { buildGraph, type GraphCommit } from '../../src/renderer/src/git/log-graph'

const commit = (id: string, ...parentIds: string[]): GraphCommit => ({ id, parentIds })

describe('buildGraph', () => {
  it('draws a straight history as one lane', () => {
    const graph = buildGraph([commit('c', 'b'), commit('b', 'a'), commit('a')])
    expect(graph.columns).toBe(1)
    expect(graph.rows).toEqual([
      { column: 0, color: 0, incoming: false, outgoing: true, through: [], joins: [], forks: [] },
      { column: 0, color: 0, incoming: true, outgoing: true, through: [], joins: [], forks: [] },
      { column: 0, color: 0, incoming: true, outgoing: false, through: [], joins: [], forks: [] },
    ])
  })

  it('opens a second lane for the second parent of a merge, and closes it at the fork point', () => {
    // m merges side (second parent) into main; both come from base.
    const graph = buildGraph([
      commit('m', 'main1', 'side1'),
      commit('main1', 'base'),
      commit('side1', 'base'),
      commit('base'),
    ])
    expect(graph.columns).toBe(2)
    const [merge, main1, side1, base] = graph.rows
    expect(merge?.forks).toEqual([{ column: 1, color: 1 }])
    expect(main1).toMatchObject({ column: 0, through: [{ column: 1, color: 1 }] })
    expect(side1).toMatchObject({ column: 1, color: 1, through: [{ column: 0, color: 0 }] })
    // base is expected by both lanes: the second one joins the first.
    expect(base).toMatchObject({ column: 0, incoming: true, joins: [{ column: 1, color: 1 }] })
  })

  it('reuses the free column once a lane has ended', () => {
    const graph = buildGraph([
      commit('m1', 'a1', 's1'),
      commit('s1', 'a1'),
      commit('a1', 'm0', 's0'),
      commit('s0', 'm0'),
      commit('m0'),
    ])
    expect(graph.columns).toBe(2)
    expect(graph.rows[3]).toMatchObject({ column: 1 })
  })

  it('lets a commit with no child start a new lane beside the others', () => {
    // "other" is a tip nothing points at, e.g. the end of a page of the history.
    const graph = buildGraph([commit('a', 'b'), commit('other', 'b'), commit('b')])
    expect(graph.rows[1]).toMatchObject({ column: 1, incoming: false, outgoing: true })
    expect(graph.rows[2]).toMatchObject({ column: 0, joins: [{ column: 1, color: 1 }] })
  })

  it('draws a fork to a lane that already waits for the second parent', () => {
    const graph = buildGraph([commit('a', 'x'), commit('m', 'y', 'x'), commit('y', 'x'), commit('x')])
    const merge = graph.rows[1]
    expect(merge?.forks).toEqual([{ column: 0, color: 0 }])
    expect(graph.columns).toBe(2)
  })

  it('is empty for no commits', () => {
    expect(buildGraph([])).toEqual({ rows: [], columns: 0 })
  })
})
