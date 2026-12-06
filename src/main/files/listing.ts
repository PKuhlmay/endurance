import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { childPath, type EntryKind, type FileEntry } from '../../shared/files'
import type { ProjectRegistry } from '../projects/registry'
import { hasCode } from './errors'

/** Not shown, as in other editors. */
const hidden = new Set(['.git', '.DS_Store'])

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

const compare = (a: FileEntry, b: FileEntry): number =>
  Number(b.kind === 'folder') - Number(a.kind === 'folder') || collator.compare(a.name, b.name)

function kindOf(found: { isDirectory(): boolean; isFile(): boolean }): EntryKind {
  if (found.isDirectory()) return 'folder'
  return found.isFile() ? 'file' : 'unavailable'
}

async function describe(
  entry: Dirent,
  resolve: (name: string) => Promise<string>,
): Promise<FileEntry> {
  const { name } = entry
  if (!entry.isSymbolicLink()) return { name, kind: kindOf(entry), link: false }
  try {
    // The registry refuses a target outside of the project before anything looks at it.
    return { name, kind: kindOf(await stat(await resolve(name))), link: true }
  } catch {
    return { name, kind: 'unavailable', link: true }
  }
}

/**
 * The entries of one folder, folders first. `folder` is the path in the tree and `location` what
 * the registry resolved it to. Null if there is no folder there.
 */
export async function readFolder(
  projects: ProjectRegistry,
  projectId: string,
  folder: string,
  location: string,
): Promise<FileEntry[] | null> {
  let found: Dirent[]
  try {
    found = await readdir(location, { withFileTypes: true })
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return null
    throw error
  }
  const entries = await Promise.all(
    found
      .filter((entry) => !hidden.has(entry.name))
      .map((entry) =>
        describe(entry, (name) => projects.resolvePath(projectId, childPath(folder, name))),
      ),
  )
  return entries.sort(compare)
}
