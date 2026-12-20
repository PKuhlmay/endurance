/**
 * Whether the commit message of a project gets the template `[TYPE] TICKET - Message` (IDE-193).
 * It is somebody's own convention, so a folder has it only if the user turned it on. The folders
 * that the app knew before there was a choice have it on, once: nobody who uses it loses it.
 * Kept by the folder, in a JSON file that only the main process writes.
 */
import { copyFileSync, readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'
import { gitCommitChannels } from '../../shared/git-commit'
import { isCleanPath } from '../projects/paths'
import type { RegisterGitPart } from './context'

export interface CommitTemplates {
  /** `root` is a `Project.root`. */
  isOn(root: string): boolean
  set(root: string, on: boolean): void
}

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
  if (typeof content !== 'object' || content === null) return { kind: 'damaged' }
  const folders = (content as { folders?: unknown }).folders
  if (!Array.isArray(folders)) return { kind: 'damaged' }
  return {
    kind: 'list',
    folders: new Set(folders.filter((each): each is string => typeof each === 'string' && isCleanPath(each))),
  }
}

/**
 * The choices, kept in `file`. Without a file the `known` folders have the template on, and the
 * file is written at once, so that a folder opened later is never taken for one of them. A file
 * that cannot be used is no reason to switch the template on again for the old folders: it is
 * all off, and the file is kept as a copy (`<file>.damaged-<time>`) before the first new choice.
 */
export function createCommitTemplates(file: string, known: () => readonly string[]): CommitTemplates {
  const saved = readFolders(file)
  const folders = saved.kind === 'list' ? saved.folders : new Set(saved.kind === 'missing' ? known() : [])
  let damaged = saved.kind === 'damaged'

  function save(): void {
    try {
      if (damaged) {
        copyFileSync(file, `${file}.damaged-${Date.now()}`)
        damaged = false
      }
      writeFileAtomically(file, `${JSON.stringify({ version: 1, folders: [...folders].sort() }, null, 2)}\n`)
    } catch (error) {
      console.error(error)
    }
  }
  if (saved.kind === 'missing') save()

  return {
    isOn: (root) => folders.has(root),
    set(root, on) {
      if (on ? folders.has(root) : !folders.delete(root)) return
      if (on) folders.add(root)
      save()
    },
  }
}

/** Nothing is on; for the tests, and for a run without a data folder. */
export function createMemoryCommitTemplates(on: readonly string[] = []): CommitTemplates {
  const folders = new Set(on)
  return {
    isOn: (root) => folders.has(root),
    set: (root, value) => void (value ? folders.add(root) : folders.delete(root)),
  }
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

export function registerGitCommitTemplate(
  { ipc, projects }: Parameters<RegisterGitPart>[0],
  templates: CommitTemplates,
): void {
  const rootOf = (projectId: string): string | null =>
    projects.list().find(({ id }) => id === projectId)?.root ?? null

  ipc.handle(gitCommitChannels.template, [isString], (projectId) => {
    const root = rootOf(projectId)
    return root !== null && templates.isOn(root)
  })
  ipc.handle(gitCommitChannels.setTemplate, [isString, isBoolean], (projectId, on) => {
    const root = rootOf(projectId)
    if (root !== null) templates.set(root, on)
  })
}
