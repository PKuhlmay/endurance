import { readFileSync } from 'node:fs'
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
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The folders in the list at `file`, or null if there is no usable file. */
function readFolders(file: string): Set<string> | null {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error)
    return null
  }
  const list = isRecord(content) && Array.isArray(content.folders) ? content.folders : []
  return new Set(list.filter((each): each is string => typeof each === 'string' && isCleanPath(each)))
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
 */
export function createProjectTrust(file: string, known: () => readonly string[]): ProjectTrust {
  const saved = readFolders(file)
  const folders = saved ?? new Set(known())

  function save(): void {
    try {
      const content = JSON.stringify({ version: 1, folders: [...folders].sort() }, null, 2)
      writeFileAtomically(file, `${content}\n`)
    } catch (error) {
      console.error(error)
    }
  }
  if (saved === null) save()

  return {
    isTrusted: (root) => folders.has(root),
    grant(root) {
      if (folders.has(root)) return
      folders.add(root)
      save()
    },
  }
}

/** A list that is only kept in memory. Nothing is trusted at first. */
export function createMemoryTrust(trusted: readonly string[] = []): ProjectTrust {
  const folders = new Set(trusted)
  return { isTrusted: (root) => folders.has(root), grant: (root) => void folders.add(root) }
}
