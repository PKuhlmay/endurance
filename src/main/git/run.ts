/** Runs git without a shell and without a terminal. */
import { spawn } from 'node:child_process'
import { message, type LocalizedText } from '../../shared/i18n'
import type { Env } from '../environment/shell-env'
import { hasProcessGroups, signalTree } from '../platform'
import { isGitMissing } from './object-reader'

export interface GitCommand {
  /** Everything after `git`. */
  args: string[]
  /** The whole environment, see `environment.ts`. */
  env: Readonly<Env>
  /** What git reads from its standard input. Without it, there is no input. */
  input?: string
  /** How `stdout` is decoded, by default as UTF-8. "latin1" keeps every byte, as a char. */
  encoding?: 'latin1'
  timeoutMs: number
  maxOutputBytes: number
  /** Aborting ends git and what it has started. */
  signal?: AbortSignal
  /** How long git gets to end after the signal to do so, before it is killed. */
  killAfterMs?: number
}

/** `killed`: ended by a signal that is not ours (the system out of memory, a closed pipe). */
export type GitRunFailure = 'not-found' | 'cancelled' | 'timeout' | 'too-large' | 'spawn' | 'killed'

export interface GitRunResult {
  /** The exit code, or null if git did not run to its end. */
  code: number | null
  stdout: string
  stderr: string
  /** Why git did not run to its end, otherwise null. */
  failure: GitRunFailure | null
}

/** Of what git complains about, the end is kept. */
const keptErrorLength = 64 * 1024
/** How long the output may stay open after git has ended, held by a process it left behind. */
const closeGraceMs = 500

/**
 * Waits for git to end. Never rejects. git and what it starts (ssh, hooks, helpers) form a
 * process group of their own, without a terminal. To stop them, the group gets SIGTERM, which
 * lets git remove its lock files, and only later SIGKILL.
 */
export function runGitCommand({
  args,
  env,
  input,
  encoding,
  timeoutMs,
  maxOutputBytes,
  signal,
  killAfterMs = 3000,
}: GitCommand): Promise<GitRunResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: null, stdout: '', stderr: '', failure: 'cancelled' })
      return
    }
    const child = spawn('git', args, {
      // Not the project's folder: a relative entry in PATH must not find a "git" in it.
      cwd: '/',
      env: { ...env },
      detached: hasProcessGroups(),
      // Windows would flash a console window for every run (IDE-118).
      windowsHide: true,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    })
    const output: Buffer[] = []
    let size = 0
    let stderr = ''
    let stopped: GitRunFailure | null = null
    let spawnError: NodeJS.ErrnoException | null = null
    let killTimer: NodeJS.Timeout | undefined
    let graceTimer: NodeJS.Timeout | undefined
    let finished = false

    function signalGroup(name: NodeJS.Signals): void {
      if (child.pid !== undefined) signalTree(child.pid, name)
    }
    function stop(reason: GitRunFailure): void {
      if (stopped !== null || finished) return
      stopped = reason
      signalGroup('SIGTERM')
      killTimer = setTimeout(() => signalGroup('SIGKILL'), killAfterMs)
    }

    const timeout = setTimeout(() => stop('timeout'), timeoutMs)
    const onAbort = (): void => stop('cancelled')
    signal?.addEventListener('abort', onAbort)

    function finish(code: number | null): void {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      clearTimeout(graceTimer)
      // What of the group ignored the signal must not outlive the run.
      if (stopped !== null) signalGroup('SIGKILL')
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', onAbort)
      child.stdout?.destroy()
      child.stderr?.destroy()
      const failure =
        stopped ??
        (spawnError === null ? null : spawnError.code === 'ENOENT' ? 'not-found' : 'spawn')
      resolve({
        code: failure === null ? code : null,
        stdout: failure === 'too-large' ? '' : Buffer.concat(output).toString(encoding ?? 'utf8'),
        stderr: spawnError === null ? stderr : spawnError.message,
        // No code and no error of the start: a signal ended it, and nobody here sent it.
        failure: failure ?? (code === null ? 'killed' : null),
      })
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stopped !== null) return
      size += chunk.length
      if (size > maxOutputBytes) stop('too-large')
      else output.push(chunk)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-keptErrorLength)
    })
    // git may end without reading all of its input.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)

    child.on('error', (error) => {
      spawnError = error
      finish(null)
    })
    child.on('close', (code) => finish(code))
    child.on('exit', (code) => {
      graceTimer = setTimeout(() => finish(code), closeGraceMs)
    })
  })
}

/** An error that carries what the UI shows of it, so that a step can stop with `throw`. */
export class DetailError extends Error {
  constructor(readonly detail: LocalizedText) {
    super(typeof detail === 'string' ? detail : detail.key)
  }
}

/** What to show of a run that did not work: what git said, else a text of our own. */
export function errorDetail({ stderr, failure }: GitRunResult): LocalizedText {
  const said = stderr.trim()
  if (failure === 'timeout') return said || message('git.main.timeout')
  if (failure === 'too-large') return message('git.main.tooLarge')
  if (failure === 'killed') return said || message('git.main.killed')
  return said || message('git.main.exited')
}

/** What to show of a failed `cat-file --batch` (see `object-reader.ts`): what git said, else a text of our own. */
export function readerDetail(error: unknown): LocalizedText {
  if (isGitMissing(error)) return message('git.status.gitMissing')
  const said = error instanceof Error ? error.message.trim() : ''
  return said || message('git.main.exited')
}
