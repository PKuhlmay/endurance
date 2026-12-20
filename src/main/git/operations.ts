/** Everything that changes a repository goes through here. */
import type { Env } from '../environment/shell-env'
import { operationEnvironment } from './environment'
import type { Repository, RepositoryLookup } from './repository'
import { runGitCommand, type GitRunResult } from './run'

export interface OperationGitOptions {
  /** Added to the environment of this one call, such as `GIT_INDEX_FILE`. */
  env?: Env
  input?: string
  timeoutMs?: number
  maxOutputBytes?: number
}

/** What a task gets that changes a repository. */
export interface GitOperation {
  repository: Repository
  /** Aborted if the operation is cancelled, its project closes or the app quits. */
  signal: AbortSignal
  /**
   * Runs git in the top folder of the working tree, so that it can never ask anything. Once
   * the signal is aborted, it runs nothing. Paths in `args` need `--literal-pathspecs` or
   * `:(literal)`.
   */
  git(args: string[], options?: OperationGitOptions): Promise<GitRunResult>
}

export interface OperationOptions {
  /**
   * For what nobody waits for, such as a quiet fetch: not started while anything runs on the
   * repository, and cancelled as soon as something else wants to.
   */
  background?: boolean
  /** Cancels the operation. */
  signal?: AbortSignal
}

export type OperationOutcome<Value> =
  | { status: 'done'; value: Value }
  /** Cancelled before it started. A task that runs learns it through its signal. */
  | { status: 'cancelled' }
  /** Only for a background operation. */
  | { status: 'busy' }
  /** The project's folder is not in a repository, or git cannot read it. */
  | { status: 'unavailable' }

export interface GitOperations {
  /**
   * Runs a task that changes the repository of a project. Tasks of one repository run one
   * after the other, also across its worktrees. Afterwards the status is refreshed. A task
   * must not call `run` for the same repository: it would wait for itself.
   */
  run<Value>(
    projectId: string,
    task: (operation: GitOperation) => Promise<Value>,
    options?: OperationOptions,
  ): Promise<OperationOutcome<Value>>
  /** Cancels what runs and what waits for a project. */
  cancel(projectId: string): void
  /**
   * The ids of the projects that have an operation running or waiting that somebody asked for
   * (IDE-192): closing them cancels it, and a pull that is cut off can leave a rebase half done.
   * A background operation such as a quiet fetch is not counted. Once per operation.
   */
  running(): string[]
  /** Cancels everything, for good. git gets its signal before this returns. */
  dispose(): void
}

/** Pushing and pulling large repositories takes a while. */
const defaultTimeoutMs = 10 * 60_000
const defaultMaxOutputBytes = 16 * 1024 * 1024

interface Pending {
  projectId: string
  background: boolean
  abort: AbortController
  /** The repository's shared git folder, which is what is locked. Null until it is known. */
  key: string | null
}

const aborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })

export function createGitOperations({
  lookup,
  environment,
  refresh,
}: {
  lookup: (projectId: string) => Promise<RepositoryLookup>
  environment: () => Promise<Readonly<Env>>
  refresh: (projectId: string) => void
}): GitOperations {
  const pending = new Set<Pending>()
  /** By repository: settles when everything queued so far has ended. */
  const queues = new Map<string, Promise<unknown>>()
  let disposed = false

  const cancelled = { status: 'cancelled' } as const

  async function enqueue<Value>(
    entry: Pending,
    task: (operation: GitOperation) => Promise<Value>,
  ): Promise<OperationOutcome<Value>> {
    const { projectId, background, abort } = entry
    const { signal } = abort
    let found: RepositoryLookup
    let env: Readonly<Env>
    try {
      found = await lookup(projectId)
      env = await environment()
    } catch (error) {
      if (signal.aborted) return cancelled
      throw error
    }
    if (signal.aborted) return cancelled
    if (found.kind !== 'repository') return { status: 'unavailable' }
    const { repository } = found
    const key = repository.commonDir

    const others = [...pending].filter((each) => each !== entry && each.key === key)
    if (background && others.length > 0) return { status: 'busy' }
    entry.key = key
    if (!background) {
      for (const other of others) if (other.background) other.abort.abort()
    }

    const before = queues.get(key) ?? Promise.resolve()
    let release = (): void => {}
    const own = new Promise<void>((resolve) => (release = resolve))
    // What comes next waits for this one and for what this one waits for.
    const queued = Promise.all([before, own])
    queues.set(key, queued)
    try {
      await Promise.race([before, aborted(signal)])
      if (signal.aborted) return cancelled
      try {
        const value = await task({
          repository,
          signal,
          git: (args, options = {}) =>
            runGitCommand({
              args: ['-C', repository.top, ...args],
              env: { ...operationEnvironment(env), ...options.env },
              input: options.input,
              timeoutMs: options.timeoutMs ?? defaultTimeoutMs,
              maxOutputBytes: options.maxOutputBytes ?? defaultMaxOutputBytes,
              signal,
            }),
        })
        return { status: 'done', value }
      } finally {
        refresh(projectId)
      }
    } finally {
      release()
      void queued.then(() => {
        if (queues.get(key) === queued) queues.delete(key)
      })
    }
  }

  return {
    async run(projectId, task, options = {}) {
      if (disposed) return cancelled
      const abort = new AbortController()
      // Known before anything is awaited, so that closing the project reaches it.
      const entry: Pending = {
        projectId,
        background: options.background ?? false,
        abort,
        key: null,
      }
      pending.add(entry)
      const stop = (): void => abort.abort()
      options.signal?.addEventListener('abort', stop)
      if (options.signal?.aborted) stop()
      try {
        return await enqueue(entry, task)
      } finally {
        pending.delete(entry)
        options.signal?.removeEventListener('abort', stop)
      }
    },
    cancel(projectId) {
      for (const entry of pending) if (entry.projectId === projectId) entry.abort.abort()
    },
    running() {
      return [...pending]
        .filter((entry) => !entry.background && !entry.abort.signal.aborted)
        .map((entry) => entry.projectId)
    },
    dispose() {
      disposed = true
      for (const entry of pending) entry.abort.abort()
    },
  }
}
