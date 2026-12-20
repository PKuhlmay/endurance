import { copyFileSync, readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'
import { isCleanPath } from './paths'

/**
 * Which folders the user trusts to run their code (IDE-130). A language server, `xcodebuild`
 * and a shell all execute what a folder brings along; for a folder from somewhere else that is
 * somebody else's code. Only the main process writes the list, and only after the user said yes
 * in a native question, or for a folder that it made for the user.
 */
export interface ProjectTrust {
  /** `root` is a `Project.root`: real, in the spelling on disk. */
  isTrusted(root: string): boolean
  /** Remembers the folder for good. */
  grant(root: string): void
  /**
   * Forgets the folder. Trust hangs on a path, so a folder that was deleted and made again, with
   * somebody else's code in it, is not the folder that was trusted (IDE-130).
   */
  revoke(root: string): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * What the file at `file` holds: the list, nothing because there is no file, or a file that is
 * there but cannot be used (unreadable, not JSON, or not a list). Only the first case may start
 * over: a list that is merely hard to read at the moment is not a list that was never made.
 */
type Saved = { kind: 'list'; folders: Set<string> } | { kind: 'missing' } | { kind: 'damaged' }

function readFolders(file: string): Saved {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' }
    console.error(error)
    return { kind: 'damaged' }
  }
  if (!isRecord(content) || !Array.isArray(content.folders)) return { kind: 'damaged' }
  return {
    kind: 'list',
    folders: new Set(content.folders.filter((each): each is string => typeof each === 'string' && isCleanPath(each))),
  }
}

/** The `root` of each project in a saved list of projects (`recent-projects.json`, `state.json`). */
export function rootsOfSavedProjects(file: string): string[] {
  try {
    const content: unknown = JSON.parse(readFileSync(file, 'utf8'))
    const list = isRecord(content) && Array.isArray(content.projects) ? content.projects : []
    return list.flatMap((each): string[] =>
      isRecord(each) && typeof each.root === 'string' && isCleanPath(each.root) ? [each.root] : [],
    )
  } catch {
    return []
  }
}

/**
 * The trust list, kept in a JSON file. If there is no file yet, the folders that the user had
 * open before this existed (`known`) become trusted once: their code has run in this app
 * already, so a question now would protect nothing. The file is written then, even if empty, so
 * that a folder opened later is never taken for one of those.
 *
 * A file that is there but cannot be used (damaged, or unreadable for a moment) is no reason to
 * trust the old folders again: that would also trust the ones the user said no to. Nothing is
 * trusted then, and the file is left alone until the user trusts a folder, which writes a new
 * one after a copy of the old (`<file>.damaged-<time>`). If the copy fails, the new trust only
 * lives until the app ends: a file that could not be read is not overwritten blind.
 */
export function createProjectTrust(file: string, known: () => readonly string[]): ProjectTrust {
  const saved = readFolders(file)
  const folders = saved.kind === 'list' ? saved.folders : new Set(saved.kind === 'missing' ? known() : [])
  let damaged = saved.kind === 'damaged'

  function save(): void {
    try {
      if (damaged) {
        copyFileSync(file, `${file}.damaged-${Date.now()}`)
        damaged = false
      }
      const content = JSON.stringify({ version: 1, folders: [...folders].sort() }, null, 2)
      writeFileAtomically(file, `${content}\n`)
    } catch (error) {
      console.error(error)
    }
  }
  if (saved.kind === 'missing') save()

  return {
    isTrusted: (root) => folders.has(root),
    grant(root) {
      if (folders.has(root)) return
      folders.add(root)
      save()
    },
    revoke(root) {
      if (!folders.delete(root)) return
      save()
    },
  }
}

/** A list that is only kept in memory. Nothing is trusted at first. */
export function createMemoryTrust(trusted: readonly string[] = []): ProjectTrust {
  const folders = new Set(trusted)
  return {
    isTrusted: (root) => folders.has(root),
    grant: (root) => void folders.add(root),
    revoke: (root) => void folders.delete(root),
  }
}
