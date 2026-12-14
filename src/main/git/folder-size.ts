/** The size of a folder where there is no `du` (Windows, IDE-119): the files, added up. */
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

export interface FolderSizeOptions {
  signal: AbortSignal
  timeoutMs: number
}

/** How many files of a folder are asked for their size at once. */
const atOnce = 64

/**
 * The bytes of all files below `folder`. Links are not followed, so that nothing is counted
 * twice; a folder that cannot be read is left out. Null if it was aborted.
 */
export async function folderSize(
  folder: string,
  { signal, timeoutMs }: FolderSizeOptions,
): Promise<number | 'timeout' | null> {
  const end = Date.now() + timeoutMs
  const folders = [folder]
  let bytes = 0
  for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
    if (signal.aborted) return null
    if (Date.now() > end) return 'timeout'
    const entries = await readdir(next, { withFileTypes: true }).catch(() => [])
    const files: string[] = []
    for (const entry of entries) {
      if (entry.isDirectory()) folders.push(join(next, entry.name))
      else if (entry.isFile()) files.push(join(next, entry.name))
    }
    for (let from = 0; from < files.length; from += atOnce) {
      const sizes = await Promise.all(
        files.slice(from, from + atOnce).map((file) =>
          lstat(file).then(
            (found) => found.size,
            () => 0,
          ),
        ),
      )
      for (const size of sizes) bytes += size
    }
  }
  return bytes
}
