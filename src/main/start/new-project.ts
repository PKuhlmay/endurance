import { mkdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { message } from '../../shared/i18n'
import type { StartFailure } from '../../shared/start'
import type { Env } from '../environment/shell-env'
import { folderNameProblem } from './checks'
import { runGit } from './git'
import { errorText, failure, inspectTarget, occupied } from './target'

const initTimeoutMs = 30_000

/** Makes `folder` an empty Git repository. The folder must be new or empty. */
export async function createRepository(
  folder: string,
  env: Readonly<Env>,
): Promise<{ status: 'created' } | StartFailure> {
  const problem = folderNameProblem(basename(folder))
  if (problem !== null) return failure(problem)

  let isNew = false
  try {
    const found = await inspectTarget(folder)
    if (found === 'occupied') return occupied(folder)
    if (found === 'free') {
      await mkdir(folder)
      isNew = true
    }
  } catch (error) {
    return failure(message('start.main.folderNotCreated'), errorText(error))
  }

  const result = await runGit(['init', '--quiet', '--', folder], env, initTimeoutMs)
  if (result.code === 0) return { status: 'created' }

  // Only what this call has made: the folder, or what git put into the empty one.
  await rm(isNew ? folder : join(folder, '.git'), { recursive: true, force: true }).catch(
    (error: unknown) => console.error(error),
  )
  if (result.failure?.code === 'ENOENT') {
    return failure(message('start.main.gitMissing'), result.failure.message)
  }
  return failure(
    message('start.main.initFailed'),
    result.stderr.trim() || (result.failure?.message ?? null),
  )
}
