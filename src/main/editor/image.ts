import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import type { ImageFile } from '../../shared/editor'
import { imageTypeOf, maxImageBytes } from '../../shared/images'
import type { ProjectRegistry } from '../projects/registry'

/**
 * Reads an image of a project and hands it over as a `data:` URL, the one way the page can load
 * a local file (its policy allows `'self'` and `data:`). Only files with the extension of an
 * image are read here, so this is no second way to read any file.
 */
export async function readProjectImage(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
): Promise<ImageFile> {
  const type = imageTypeOf(path)
  if (type === null) return { kind: 'refused', reason: 'not-an-image' }
  let location: string
  try {
    location = await projects.resolvePath(projectId, path)
  } catch (error) {
    console.error(error)
    return { kind: 'refused', reason: 'no-access' }
  }
  let handle
  try {
    // Non-blocking, or opening a named pipe would wait for someone to write into it.
    handle = await open(location, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : ''
    return code === 'ENOENT' ? { kind: 'missing' } : { kind: 'refused', reason: 'no-access' }
  }
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) return { kind: 'refused', reason: 'not-a-file' }
    if (stats.size > maxImageBytes) return { kind: 'refused', reason: 'too-large' }
    const bytes = await handle.readFile()
    // The file may have grown between the size and the read.
    if (bytes.length > maxImageBytes) return { kind: 'refused', reason: 'too-large' }
    return {
      kind: 'image',
      version: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      url: `data:${type.mime};base64,${bytes.toString('base64')}`,
    }
  } catch {
    return { kind: 'refused', reason: 'no-access' }
  } finally {
    await handle.close()
  }
}
