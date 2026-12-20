/**
 * What the SCSS server (some-sass-language-server) needs from the app, and that vtsls does not:
 * settings with the Nuxt aliases, and the file changes that it does not watch for itself.
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

type Json = Record<string, unknown>

/**
 * Nuxt's aliases for the source folder. The server finds a reference by exact key, or by what
 * is left of it up to the first `/` and that `/`, so each key ends with a slash and so does its
 * value (checked against the real server in `tests/unit/language-somesass.test.ts`).
 */
export const aliasPrefixes: readonly string[] = ['~/', '@/']

/**
 * The folder that `~` and `@` stand for, relative to the project, with slashes on both sides as
 * the server wants it. Nuxt 4 has its `srcDir` in `app/`, Nuxt 3 and others at the root.
 */
export function aliasTarget(projectRoot: string, folderExists = existsSync): string {
  return folderExists(join(projectRoot, 'app')) ? '/app/' : '/'
}

/**
 * What the server asks for with `workspace/configuration`. It asks for `somesass` and `editor`
 * and must get an object for both: an error or `null` makes its first scan fail, and then it
 * knows no other file (every definition and completion across files is empty).
 */
export function somesassSettings(projectRoot: string, folderExists = existsSync): Json {
  const target = aliasTarget(projectRoot, folderExists)
  return {
    somesass: {
      workspace: {
        importAliases: Object.fromEntries(aliasPrefixes.map((prefix) => [prefix, target])),
        exclude: ['**/.git/**', '**/node_modules/**', '**/.nuxt/**', '**/.output/**'],
      },
    },
    editor: {},
  }
}

/** What `workspace/didChangeWatchedFiles` calls a change. */
export const fileChangeType = { created: 1, changed: 2, deleted: 3 } as const

export interface WatchedFileChange {
  uri: string
  type: (typeof fileChangeType)[keyof typeof fileChangeType]
}

const ignoredFolders: ReadonlySet<string> = new Set(['node_modules', '.git', '.nuxt', '.output'])

/** Whether a change to this path (relative to the project) can matter to the server. */
export function isStylePath(relative: string): boolean {
  if (!/\.(css|scss|sass|vue)$/i.test(relative)) return false
  return !relative.split('/').some((part) => ignoredFolders.has(part))
}

export interface WatchedFilesForwarder {
  /** One event of the file watcher of a project, with the path relative to the project. */
  onPath(projectId: string, relative: string | null): void
  close(): void
}

/** What a server needs to hear of a file that is there, is not open and may have changed. */
export type ClosedFileChanges = (uri: string) => WatchedFileChange[]

/** some-sass-language-server ignores "changed" for what it cached: drop the file, then read it. */
const droppedThenCreated: ClosedFileChanges = (uri) => [
  { uri, type: fileChangeType.deleted },
  { uri, type: fileChangeType.created },
]

export interface ForwarderOptions {
  /** Whether the server of the project runs. Nothing is read for a project without. */
  isActive(projectId: string): boolean
  /** Whether a path (relative to the project) can matter to the server; stylesheets by default. */
  matches?(relative: string): boolean
  /** What is sent for a file that is there and not open; dropped, then created by default. */
  closedFileChanges?: ClosedFileChanges
  projectRoot(projectId: string): string | undefined
  send(projectId: string, changes: WatchedFileChange[]): void
  /** Whether the UI has the file open in the server. */
  isOpen(projectId: string, uri: string): boolean
  /** Quiet time before the events of a burst are looked at. */
  delayMs?: number
  /** Whether a path is a file now. */
  isFile?(path: string): Promise<boolean>
}

const isFileOnDisk = (path: string): Promise<boolean> =>
  stat(path).then(
    (stats) => stats.isFile(),
    () => false,
  )

/**
 * The server does not watch files itself. The file tree already has one recursive watch per
 * project, and passes its events here. They name a path, not what happened, so the file system
 * decides: a file that is not there was deleted, one that is there is new or changed.
 *
 * What the server does with that (seen with 2.3.9, `tests/unit/language-somesass.test.ts`):
 * "changed" is ignored for a file that it has cached and that is not open, so it never reads
 * the new text. "deleted" drops the cache entry, and "created" reads the file again, except for
 * a partial (`_name.scss`), which it only reads when another file asks for it. So a file that is
 * there and not open is sent as deleted and then created; an open one as changed, which
 * leaves the text of the editor in charge.
 */
export function createWatchedFilesForwarder(options: ForwarderOptions): WatchedFilesForwarder {
  const {
    delayMs = 150,
    isFile = isFileOnDisk,
    matches = isStylePath,
    closedFileChanges = droppedThenCreated,
  } = options
  const pending = new Map<string, Set<string>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The flush that runs or ran last: the next one starts after it, so that the messages keep their order. */
  let flushing: Promise<void> = Promise.resolve()

  async function flush(): Promise<void> {
    const batches = [...pending]
    pending.clear()
    for (const [projectId, paths] of batches) {
      const root = options.projectRoot(projectId)
      if (root === undefined || !options.isActive(projectId)) continue
      const changes = await Promise.all(
        [...paths].map(async (relative): Promise<WatchedFileChange[]> => {
          const path = join(root, relative)
          const uri = pathToFileURL(path).href
          if (!(await isFile(path))) return [{ uri, type: fileChangeType.deleted }]
          if (options.isOpen(projectId, uri)) return [{ uri, type: fileChangeType.changed }]
          return closedFileChanges(uri)
        }),
      )
      options.send(projectId, changes.flat())
    }
  }

  return {
    onPath(projectId, relative) {
      if (relative === null || !matches(relative) || !options.isActive(projectId)) return
      const paths = pending.get(projectId)
      if (paths) paths.add(relative)
      else pending.set(projectId, new Set([relative]))
      timer ??= setTimeout(() => {
        timer = undefined
        flushing = flushing.then(flush).catch(() => undefined)
      }, delayMs)
    },
    close() {
      clearTimeout(timer)
      timer = undefined
      pending.clear()
    },
  }
}
