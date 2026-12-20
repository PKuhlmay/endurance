import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, posix, win32 } from 'node:path'
import { hasWindowsNames, isAtOrBelowPath, isNetworkPath } from '../../shared/paths'
import { currentPlatform, type Platform } from '../platform'

/**
 * Whether a path lies inside a folder. Nothing here compares path strings: two paths mean the
 * same file when device and inode match. So prefixes (/a/bc is not in /a/b), upper and lower
 * case, Unicode normalization and firmlinks are decided by the file system itself.
 */

/** What a file is, however its path is spelled: device and inode. */
export interface FileIdentity {
  dev: bigint
  ino: bigint
}

export const isSameFile = (a: FileIdentity, b: FileIdentity): boolean =>
  a.dev === b.dev && a.ino === b.ino

/** Follows links. Rejects like `stat` if there is nothing there. */
export async function identify(path: string): Promise<FileIdentity> {
  const { dev, ino } = await stat(path, { bigint: true })
  return { dev, ino }
}

/**
 * Absolute and already normalized. The rest is refused, not tidied: behind a link, ".." means
 * something else to the file system than to string handling, and the caller must not use one
 * path while the check looked at another.
 */
export function isCleanPath(path: string, platform: Platform = currentPlatform()): boolean {
  const flavor = platform === 'win32' ? win32 : posix
  // On Windows also no device name (`CON`, `nul.txt`) and no `file:stream`: those lead to a device
  // or into a hidden stream, not to the file the name seems to give.
  return (
    flavor.isAbsolute(path) &&
    !path.includes('\0') &&
    flavor.resolve(path) === path &&
    hasWindowsNames(path)
  )
}

/**
 * Whether the file system may be asked about this path at all. A path over the network or to a
 * device (`\\host\share`, `\\?\`, `/net/host`) makes Windows open an SMB connection and send
 * the user's NetNTLM hash, so it only counts when it lies within the root of a project that is
 * itself there, which the user has opened. Judged on the spelling, before any call.
 */
export const mayReach = (path: string, root: string): boolean =>
  !isNetworkPath(path) || isAtOrBelowPath(path, root)

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** True only if there is no entry at all, not even a link that leads nowhere. */
export async function isAbsent(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return false
  } catch (error) {
    return isMissing(error)
  }
}

/**
 * Where a path really is, with all links resolved. What does not exist yet is appended to the
 * real location of the folder it would be created in. Null if that cannot be known.
 */
async function realLocation(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (error) {
    // A loop, a file used as a folder, no permission: refuse. A link that leads nowhere is
    // refused too, because writing to it would create its target, wherever that is.
    if (!isMissing(error) || !(await isAbsent(path))) return null
  }
  const parent = dirname(path)
  if (parent === path) return null
  const location = await realLocation(parent)
  if (location === null) return null
  // Windows says "missing", not "not a directory", for a path below a file.
  const notAFolder =
    !(await isAbsent(parent)) &&
    !(await stat(location).then((found) => found.isDirectory(), () => false))
  if (notAFolder) return null
  return join(location, basename(path))
}

/** Whether the real location is the folder itself, or anything below it. */
async function isAtOrBelow(folder: FileIdentity, location: string): Promise<boolean> {
  for (let current = location; ; current = dirname(current)) {
    const found = await identify(current).catch(() => null)
    if (found !== null && isSameFile(found, folder)) return true
    if (dirname(current) === current) return false
  }
}

/**
 * For reading and writing what a path leads to: follows every link, the last one included.
 * Returns the real location if it is the root or lies inside it, otherwise null. The caller
 * has to use the returned path, not the one it asked about.
 */
export async function resolveInside(root: FileIdentity, path: string): Promise<string | null> {
  if (!isCleanPath(path)) return null
  const location = await realLocation(path)
  return location !== null && (await isAtOrBelow(root, location)) ? location : null
}

/**
 * For acting on a directory entry: creating, renaming, deleting. Follows the links on the way,
 * but not the last one, so a link is renamed or deleted itself and never what it points at.
 * Returns the path of the entry if its folder lies inside the root, otherwise null. The root
 * itself is never an entry inside the root.
 */
export async function resolveEntryInside(root: FileIdentity, path: string): Promise<string | null> {
  if (!isCleanPath(path) || dirname(path) === path) return null
  const folder = await resolveInside(root, dirname(path))
  return folder === null ? null : join(folder, basename(path))
}
