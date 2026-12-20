import type { BigIntStats } from 'node:fs'
import { link, lstat, mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  childPath,
  isHtmlPath,
  parentPath,
  relativePath,
  type FileFailure,
  type FileResult,
  type NewEntryKind,
  type PathKind,
  type TrashResult,
} from '../../shared/files'
import { isWindowsName, isWindowsPath } from '../../shared/paths'
import type { ProjectRegistry } from '../projects/registry'
import { isSameFile } from '../projects/paths'
import { hasCode } from './errors'

/*
 * What the file tree does to files. Every path goes through `resolveEntry`, which also rejects
 * the call if it is outside of the project: a link in the last place is acted on itself.
 */

export interface TrashCandidate {
  name: string
  kind: 'file' | 'folder' | 'link'
  /** Open files below it that hold typed text, as the page names them. */
  unsaved: string[]
}

export interface TrashActions {
  /** Asks the user. */
  confirmTrash(entry: TrashCandidate): Promise<boolean>
  trashItem(path: string): Promise<void>
}

/** What the file tree does on the system, beyond the project: asking the user, Trash, Finder. */
export interface FileActions extends TrashActions {
  /** Shows the entry selected in a Finder window. */
  showInFinder(path: string): void
  /** Puts text on the clipboard. */
  copyText(text: string): void
  /** Opens an address with the program that macOS has for it: a file:// one, the browser. */
  openExternal(url: string): Promise<void>
}

const done: FileResult = { ok: true }
const failed = (reason: FileFailure): FileResult => ({ ok: false, reason })

/** One name in a folder: nothing that leads elsewhere, on Windows also by its own rules. */
const isEntryName = (folder: string, name: string): boolean =>
  name !== '' &&
  name !== '.' &&
  name !== '..' &&
  !name.includes('/') &&
  !name.includes('\0') &&
  // Windows says "missing" for a name that is too long, so it is refused here (255 characters).
  (!isWindowsPath(folder) || (isWindowsName(name) && name.length <= 255))

export function failureOf(error: unknown): FileResult {
  if (hasCode(error, 'EEXIST', 'ENOTEMPTY', 'EISDIR')) return failed('exists')
  if (hasCode(error, 'ENOENT', 'ENOTDIR')) return failed('missing')
  if (hasCode(error, 'EACCES', 'EPERM', 'EROFS')) return failed('denied')
  if (hasCode(error, 'ENAMETOOLONG', 'EILSEQ')) return failed('invalid-name')
  console.error(error)
  return failed('failed')
}

/** What is at `path` itself, a link not followed. Null if there is nothing. */
async function lookUp(path: string): Promise<BigIntStats | null> {
  try {
    return await lstat(path, { bigint: true })
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return null
    throw error
  }
}

export async function createEntry(
  projects: ProjectRegistry,
  projectId: string,
  folder: string,
  name: string,
  kind: NewEntryKind,
): Promise<FileResult> {
  if (!isEntryName(folder, name)) return failed('invalid-name')
  const path = await projects.resolveEntry(projectId, childPath(folder, name))
  try {
    // Windows follows a link that leads nowhere, also with "wx", and would write where it points.
    if ((await lookUp(path)) !== null) return failed('exists')
    // Both fail if anything has got the name meanwhile, in one step.
    if (kind === 'folder') await mkdir(path)
    else await writeFile(path, '', { flag: 'wx' })
    return done
  } catch (error) {
    return failureOf(error)
  }
}

/**
 * `rename` replaces what has the new name, so it must only run when that name is free. The one
 * exception is a change of case: macOS then finds the entry itself under the new name.
 */
async function move(from: string, to: string, source: BigIntStats): Promise<FileResult> {
  const target = await lookUp(to)
  if (target !== null) {
    // The same file, and no entry spelled like the new name: `to` is another spelling of
    // `from`. A second hard link would be listed under the new name.
    const isItself =
      isSameFile(source, target) && !(await readdir(dirname(to))).includes(basename(to))
    if (!isItself) return failed('exists')
  } else if (source.isFile()) {
    // A new hard link cannot replace anything, even what appears just now.
    try {
      await link(from, to)
    } catch (error) {
      if (hasCode(error, 'EEXIST')) return failed('exists')
      // A file system without hard links: the check above has to do.
      await rename(from, to)
      return done
    }
    await unlink(from).catch(async (error: unknown) => {
      await unlink(to)
      throw error
    })
    return done
  }
  // For folders and links there is no such step: what appears between the check and here can
  // only be replaced if it is an empty folder, or if both are no folders.
  await rename(from, to)
  return done
}

export async function renameEntry(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  name: string,
): Promise<FileResult> {
  if (!isEntryName(path, name)) return failed('invalid-name')
  const from = await projects.resolveEntry(projectId, path)
  const to = await projects.resolveEntry(projectId, childPath(parentPath(path), name))
  try {
    const source = await lookUp(from)
    if (source === null) return failed('missing')
    if (basename(path) === name) return done
    return await move(from, to, source)
  } catch (error) {
    return failureOf(error)
  }
}

export async function trashEntry(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  actions: TrashActions,
  unsaved: string[],
): Promise<TrashResult> {
  const found = await lookUp(await projects.resolveEntry(projectId, path))
  if (found === null) return failed('missing')
  const kind = found.isSymbolicLink() ? 'link' : found.isDirectory() ? 'folder' : 'file'
  if (!(await actions.confirmTrash({ name: basename(path), kind, unsaved }))) {
    return { ok: false, reason: 'cancelled' }
  }
  // Checked again: the user took their time, and the project may be closed by now.
  const entry = await projects.resolveEntry(projectId, path)
  try {
    if ((await lookUp(entry)) === null) return failed('missing')
    await actions.trashItem(entry)
    return done
  } catch (error) {
    console.error(error)
    return failed('failed')
  }
}

/** Shows an entry of the project, or the project folder itself, in the Finder. */
export async function revealEntry(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  show: (path: string) => void,
): Promise<FileResult> {
  const project = projects.list().find((each) => each.id === projectId)
  if (!project) throw new Error(`Project is not open: ${projectId}`)
  // The project folder is no "entry" for the registry, but it is a place that may be shown.
  const entry =
    path === project.root
      ? await projects.resolvePath(projectId, path)
      : await projects.resolveEntry(projectId, path)
  if ((await lookUp(entry)) === null) return failed('missing')
  show(entry)
  return done
}

/**
 * Puts the path of an entry on the clipboard. The path is checked like any other, but the text
 * is spelled as the tree spells it (a link in the middle is not followed), and the entry need
 * not exist: a tab can outlive its file.
 */
export async function copyEntryPath(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  kind: PathKind,
  copy: (text: string) => void,
): Promise<FileResult> {
  const project = projects.list().find((each) => each.id === projectId)
  if (!project) throw new Error(`Project is not open: ${projectId}`)
  if (kind === 'relative') {
    // The registry rejects the project folder itself, which has no relative path.
    await projects.resolveEntry(projectId, path)
    const relative = relativePath(project.root, path)
    // The registry has just said that the path is inside, so this is only a safeguard.
    if (relative === null) throw new Error(`Path is not below the project folder: ${path}`)
    copy(relative)
  } else {
    if (path === project.root) await projects.resolvePath(projectId, path)
    else await projects.resolveEntry(projectId, path)
    copy(path)
  }
  return done
}

/**
 * Opens an HTML file of the project in the default browser, as a file:// address. What opens
 * is the file as it is saved. A link is followed, and rejected if it leads out of the project.
 */
export async function openInBrowser(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  open: (url: string) => Promise<void>,
): Promise<FileResult> {
  // Not for the page to decide: whatever the system opens for a file address may start a program.
  if (!isHtmlPath(path)) throw new Error(`Not an HTML file: ${path}`)
  // Follows a link and rejects it if the target is outside of the project.
  const file = await projects.resolvePath(projectId, path)
  if (!isHtmlPath(file)) throw new Error(`Not an HTML file: ${file}`)
  try {
    if (!(await stat(file)).isFile()) return failed('missing')
    await open(pathToFileURL(file).href)
    return done
  } catch (error) {
    return failureOf(error)
  }
}
