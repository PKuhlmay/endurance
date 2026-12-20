import { stat } from 'node:fs/promises'
import type { OpenFailureReason } from '../../shared/projects'

/**
 * Looks at the folder again after opening it failed, to say why (IDE-195): gone, not a folder,
 * not allowed to be read, or something this cannot tell. The first failure's own text is kept
 * in the log, not shown.
 */
export async function openFailureReason(path: string): Promise<OpenFailureReason> {
  try {
    return (await stat(path)).isDirectory() ? 'failed' : 'not-a-folder'
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing'
    if (code === 'EACCES' || code === 'EPERM') return 'denied'
    return 'failed'
  }
}
