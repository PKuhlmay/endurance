/** A lane that touches a row: where it stands, and which of the colours it has. */
export interface GraphLane {
  column: number
  color: number
}

/** The lines one row of the history draws, which meet those of the rows above and below. */
export interface GraphRow {
  /** The column of the commit's dot. */
  column: number
  color: number
  /** A line comes in from above: some row above has this commit as a parent. */
  incoming: boolean
  /** A line leaves below, towards the first parent. */
  outgoing: boolean
  /** Lanes that pass the row without touching the dot. */
  through: GraphLane[]
  /** Lanes from above that end at the dot, too: more children have this commit as a parent. */
  joins: GraphLane[]
  /** Lanes from the dot to below, for the parents after the first: a merge. */
  forks: GraphLane[]
}

export interface Graph {
  rows: GraphRow[]
  /** How many columns the widest row needs. */
  columns: number
}

export interface GraphCommit {
  id: string
  parentIds: readonly string[]
}

/** A lane waits for one commit: the parent that the commits above it point at. */
interface Lane {
  id: string
  color: number
}

/**
 * The lanes of a history, newest commit first and each commit after its children, which is what
 * `git log` lists. A lane runs down from a commit to its parent; a commit that two lanes wait
 * for ends both. Colours are counted up, so the lanes that are open at once differ.
 */
export function buildGraph(commits: readonly GraphCommit[]): Graph {
  const lanes: (Lane | null)[] = []
  const rows: GraphRow[] = []
  let nextColor = 0
  let columns = 0

  const freeColumn = (): number => {
    const free = lanes.indexOf(null)
    return free >= 0 ? free : lanes.length
  }

  for (const commit of commits) {
    const waiting = lanes.flatMap((lane, column) => (lane?.id === commit.id ? [column] : []))
    const incoming = waiting.length > 0
    const column = waiting[0] ?? freeColumn()
    const color = lanes[column]?.color ?? nextColor++

    const through: GraphLane[] = []
    lanes.forEach((lane, at) => {
      if (lane && !waiting.includes(at)) through.push({ column: at, color: lane.color })
    })
    const joins = waiting.slice(1).map((at) => ({ column: at, color: lanes[at]?.color ?? 0 }))
    for (const at of waiting) lanes[at] = null

    const [first, ...others] = commit.parentIds
    if (first !== undefined) lanes[column] = { id: first, color }
    const forks: GraphLane[] = []
    for (const parent of others) {
      const existing = lanes.findIndex((lane) => lane?.id === parent)
      const lane = lanes[existing]
      if (lane) {
        forks.push({ column: existing, color: lane.color })
        continue
      }
      const at = freeColumn()
      lanes[at] = { id: parent, color: nextColor }
      forks.push({ column: at, color: nextColor++ })
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop()
    const reach = Math.max(column, ...[...through, ...joins, ...forks].map((lane) => lane.column))
    columns = Math.max(columns, reach + 1)
    rows.push({ column, color, incoming, outgoing: first !== undefined, through, joins, forks })
  }
  return { rows, columns }
}
