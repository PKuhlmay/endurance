import { lstat, readdir } from 'node:fs/promises'
import { message as text, type LocalizedText } from '../../shared/i18n'
import type { StartFailure } from '../../shared/start'

export const failure = (message: LocalizedText, detail: string | null = null): StartFailure => ({
  status: 'failed',
  message,
  detail,
})

export const occupied = (target: string): StartFailure =>
  failure(text('start.main.occupied', { target }))

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * What is where a new project folder is meant to go. Only "free" and "empty" may be used. A
 * link counts as occupied, even one that leads to an empty folder.
 */
export async function inspectTarget(path: string): Promise<'free' | 'empty' | 'occupied'> {
  try {
    if (!(await lstat(path)).isDirectory()) return 'occupied'
    return (await readdir(path)).length === 0 ? 'empty' : 'occupied'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'free'
    throw error
  }
}
