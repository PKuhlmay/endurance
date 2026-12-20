import { constants, copyFileSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { writeFileAtomically } from '../atomic-write'
import { isCleanPath } from '../projects/paths'

export interface RecentEntry {
  /** `Project.root`. */
  root: string
  /** Milliseconds since 1970. */
  openedAt: number
}

export interface RecentProjects {
  /** The latest first, each folder once. */
  entries(): RecentEntry[]
  add(root: string, openedAt: number): void
  remove(root: string): void
}

export const maxRecentProjects = 50

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isEntry = (value: unknown): value is RecentEntry =>
  isRecord(value) &&
  typeof value.root === 'string' &&
  isCleanPath(value.root) &&
  typeof value.openedAt === 'number' &&
  Number.isFinite(value.openedAt)

/** Puts a file aside that cannot be read, so that the next write does not destroy it (IDE-148). */
function keepCopy(file: string): void {
  const extension = extname(file)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const copy = join(dirname(file), `${basename(file, extension)}.unreadable-${stamp}${extension}`)
  try {
    copyFileSync(file, copy, constants.COPYFILE_EXCL)
  } catch (error) {
    console.error(error)
  }
}

function readEntries(file: string): RecentEntry[] {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    // No file yet is the normal first start.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(error)
      keepCopy(file)
    }
    return []
  }
  const list = isRecord(content) && Array.isArray(content.projects) ? content.projects : []
  const seen = new Set<string>()
  return list
    .filter(isEntry)
    .sort((a, b) => b.openedAt - a.openedAt)
    .filter(({ root }) => !seen.has(root) && seen.add(root))
    .slice(0, maxRecentProjects)
    .map(({ root, openedAt }) => ({ root, openedAt }))
}

function writeEntries(file: string, entries: readonly RecentEntry[]): void {
  try {
    const content = JSON.stringify({ version: 1, projects: entries }, null, 2)
    writeFileAtomically(file, `${content}\n`)
  } catch (error) {
    console.error(error)
  }
}

/**
 * The recently opened projects, kept in a JSON file. A missing or broken file counts as an
 * empty list. The list is read once; after that, memory is what counts.
 */
export function createRecentProjects(file: string): RecentProjects {
  let entries = readEntries(file)

  function change(next: RecentEntry[]): void {
    entries = next
    writeEntries(file, entries)
  }
  const without = (root: string): RecentEntry[] => entries.filter((entry) => entry.root !== root)

  return {
    entries: () => entries.map((entry) => ({ ...entry })),
    add: (root, openedAt) =>
      change([{ root, openedAt }, ...without(root)].slice(0, maxRecentProjects)),
    remove: (root) => change(without(root)),
  }
}
