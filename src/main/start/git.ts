import { execFile } from 'node:child_process'
import type { Env } from '../environment/shell-env'

/** Would point git at another repository than the one in the folder it is asked about. */
const repositoryVariables = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_NAMESPACE',
]

/** The user environment, without a repository that the app may have been started in. */
export function gitEnvironment<Value extends string | undefined>(
  env: Readonly<Record<string, Value>>,
): Record<string, Value> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !repositoryVariables.includes(name)),
  )
}

export interface GitResult {
  /** The exit code, or null if git did not run to its end. */
  code: number | null
  stdout: string
  stderr: string
  /** Why git did not run or was stopped, otherwise null. */
  failure: NodeJS.ErrnoException | null
}

/** Runs git without a shell and waits for it. Never rejects. */
export function runGit(
  args: string[],
  env: Readonly<Env>,
  timeoutMs: number,
  /** How much output is taken; more than that counts as a failure. */
  maxBuffer = 1024 * 1024,
): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        // Not the folder of the app, or a project: a relative entry in PATH must not find a "git" in it.
        cwd: '/',
        env: gitEnvironment(env),
        timeout: timeoutMs,
        maxBuffer,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null
        const failure = code === null ? (error as NodeJS.ErrnoException) : null
        resolve({ code, stdout, stderr, failure })
      },
    )
  })
}

const branchTimeoutMs = 5000

/**
 * The checked out branch of the repository that `folder` is in, or the short commit id if HEAD
 * is detached. Null without a repository, or if git cannot tell.
 */
export async function readBranch(folder: string, env: Readonly<Env>): Promise<string | null> {
  const ask = (...args: string[]): Promise<GitResult> =>
    runGit(['-C', folder, ...args], env, branchTimeoutMs)

  const branch = await ask('symbolic-ref', '--quiet', '--short', 'HEAD')
  if (branch.code === 0) return branch.stdout.trim() || null
  // With --quiet, 1 means: a repository, but HEAD is not a branch.
  if (branch.code !== 1) return null
  const commit = await ask('rev-parse', '--short', 'HEAD')
  return commit.code === 0 ? commit.stdout.trim() || null : null
}
