import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { message, type LocalizedText } from '../../shared/i18n'
import type { CloneProgress, StartFailure } from '../../shared/start'
import type { Env } from '../environment/shell-env'
import { currentPlatform, hasProcessGroups, programFile, signalTree, signalTreeNow, type Platform } from '../platform'
import { gitProtocols } from './checks'
import { gitEnvironment } from './git'
import { errorText, failure, inspectTarget, occupied } from './target'

export interface CloneRequest {
  /** Has passed `cloneAddressProblem`. */
  address: string
  /** The folder to create: absolute, its last part has passed `folderNameProblem`. */
  target: string
  env: Readonly<Env>
  onProgress: (progress: CloneProgress) => void
  /** How long git gets to end after a cancel before it is killed. */
  killAfterMs?: number
  platform?: Platform
  /** The two calls that place the clone; a test shows with them what Windows does. */
  fileSystem?: Pick<typeof import('node:fs'), 'renameSync' | 'rmdirSync'>
  /** How long to wait between two tries to place the clone. */
  retryMs?: number
}

/** How often the rename of the finished clone is tried. */
const renameTries = 5

export type CloneOutcome = { status: 'cloned' } | { status: 'cancelled' } | StartFailure

export interface CloneJob {
  /** Never rejects. */
  done: Promise<CloneOutcome>
  cancel(): void
  /** For quitting the app: kills git and removes what it has made, before returning. */
  abandon(): void
}

/** How long the output may stay open after git has ended, held by a process it left behind. */
const closeGraceMs = 500
const keptMessageLines = 20

/** Nobody can answer a question here, so git and ssh must fail instead of asking. */
function cloneEnvironment(env: Readonly<Env>): Env {
  return {
    ...gitEnvironment(env),
    GIT_TERMINAL_PROMPT: '0',
    // Set but empty: wins over core.askPass and SSH_ASKPASS, and stands for "none".
    GIT_ASKPASS: '',
    // For ssh: no password window. Without a terminal (`detached`) it then gives up at once.
    SSH_ASKPASS_REQUIRE: 'never',
    GCM_INTERACTIVE: 'never',
    // Also holds for addresses that the user's Git configuration rewrites.
    GIT_ALLOW_PROTOCOL: gitProtocols,
  }
}

/** The steps that are known by name get a text of our own; any other is shown as git says it. */
const phases: Partial<Record<string, LocalizedText>> = {
  'Counting objects': message('start.main.phase.counting'),
  'Compressing objects': message('start.main.phase.compressing'),
  'Receiving objects': message('start.main.phase.receiving'),
  'Resolving deltas': message('start.main.phase.resolving'),
  'Updating files': message('start.main.phase.updating'),
}

/** A line of `git clone --progress`, such as "Receiving objects:  45% (450/1000)". */
export function parseProgress(line: string): CloneProgress | null {
  const found = /^(?:remote: )?([^:]+):\s+(\d{1,3})% \(\d+\/\d+\)/.exec(line)
  if (!found) return null
  const [, step = '', percent = ''] = found
  return { phase: phases[step] ?? step, percent: Number(percent) }
}

function failureFrom(messages: string): StartFailure {
  const detail = messages || null
  if (/Host key verification failed/i.test(messages)) {
    return failure(message('start.main.cloneHostKey'), detail)
  }
  // git may be translated (Homebrew's is, but not all of its messages); ssh is not.
  const login =
    /terminal prompts disabled|Authentication failed|Authentifizierung fehlgeschlagen|could not read (Username|Password)|Permission denied \(/i
  if (login.test(messages)) {
    return failure(message('start.main.cloneLogin'), detail)
  }
  return failure(message('start.main.cloneFailed'), detail)
}

interface GitExit {
  code: number | null
  messages: string[]
  spawnError: NodeJS.ErrnoException | null
}

/** Reports the progress lines and keeps the other ones, until git has ended. */
function waitForClone(
  child: ChildProcess,
  onProgress: (progress: CloneProgress) => void,
): Promise<GitExit> {
  return new Promise((resolve) => {
    const messages: string[] = []
    let unfinished = ''
    const take = (line: string): void => {
      if (line.trim() === '') return
      const progress = parseProgress(line)
      if (progress) onProgress(progress)
      else if (messages.push(line.trimEnd()) > keptMessageLines) messages.shift()
    }
    const finish = (code: number | null, spawnError: NodeJS.ErrnoException | null): void => {
      take(unfinished)
      unfinished = ''
      child.stderr?.destroy()
      resolve({ code, messages, spawnError })
    }

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      // Progress lines end with a carriage return only.
      const lines = (unfinished + chunk).split(/[\r\n]/)
      unfinished = lines.pop() ?? ''
      lines.forEach(take)
    })
    child.on('error', (error) => finish(null, error))
    child.on('close', (code) => finish(code, null))
    child.on('exit', (code) => setTimeout(() => finish(code, null), closeGraceMs).unref())
  })
}

/**
 * Clones into a folder of its own next to the target and renames that to the target at the
 * end. So whatever has to be cleaned up after a failure or a cancel is the clone's own, and a
 * folder that is not empty is never touched: renaming only replaces an empty one.
 */
export function startClone({
  address,
  target,
  env,
  onProgress,
  killAfterMs = 3000,
  platform = currentPlatform(),
  fileSystem: files = { renameSync, rmdirSync },
  retryMs = 200,
}: CloneRequest): CloneJob {
  const staging = join(dirname(target), `.endurance-clone-${randomUUID()}`)
  let hasStaging = false
  let stopped = false
  let child: ChildProcess | null = null
  let killTimer: NodeJS.Timeout | undefined

  /** git and what it started (ssh, the https helper) form a process group of their own. */
  function signalGit(signal: NodeJS.Signals): void {
    if (child?.pid !== undefined) signalTree(child.pid, signal)
  }

  const removal = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }

  /** Waits for the removal, as the app goes on meanwhile: a half-made clone can be large. */
  async function removeStaging(): Promise<void> {
    if (!hasStaging) return
    try {
      await rm(staging, removal)
      hasStaging = false
    } catch (error) {
      console.error(error)
    }
  }

  /** For quitting the app, which cannot wait for anything. */
  function removeStagingNow(): void {
    if (!hasStaging) return
    try {
      rmSync(staging, removal)
      hasStaging = false
    } catch (error) {
      console.error(error)
    }
  }

  /**
   * Renames the finished clone to the target. A virus scanner or the indexer on Windows may hold
   * the new files for a moment, which fails the rename with EPERM, EBUSY or EACCES; a loss of the
   * finished clone for that would be a pity, so it is tried a few times.
   */
  async function placeStaging(): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        files.renameSync(staging, target)
        return
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException
        if (attempt >= renameTries || !(code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, retryMs))
      }
    }
  }

  async function run(): Promise<CloneOutcome> {
    const git = programFile('git', env, platform)
    if (git === null) return failure(message('start.main.gitMissing'))
    try {
      if ((await inspectTarget(target)) === 'occupied') return occupied(target)
      if (stopped) return { status: 'cancelled' }
      // Not mkdtemp: the project folder should get the usual permissions.
      mkdirSync(staging)
      hasStaging = true
    } catch (error) {
      return failure(message('start.main.cloneNothingCreated'), errorText(error))
    }

    child = spawn(git, ['clone', '--progress', '--', address, staging], {
      cwd: dirname(target),
      env: cloneEnvironment(env),
      detached: hasProcessGroups(),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const exit = await waitForClone(child, (progress) => {
      if (!stopped) onProgress(progress)
    })

    if (stopped) {
      // Nothing of git's may still be writing when the folder is removed.
      signalGit('SIGKILL')
      return { status: 'cancelled' }
    }
    if (exit.spawnError?.code === 'ENOENT') {
      return failure(message('start.main.gitMissing'), exit.spawnError.message)
    }
    if (exit.code !== 0) {
      const messages = exit.messages
        // "Cloning into '…'..." names the temporary folder and says nothing.
        .filter((line) => !(line.includes(staging) && line.endsWith('...')))
        .join('\n')
        .replaceAll(staging, target)
      return failureFrom(messages || (exit.spawnError?.message ?? ''))
    }

    try {
      // Windows does not replace an empty folder by renaming onto it (EPERM). Taking the folder
      // away first, on every system, keeps the guarantee: one that is not empty fails here with
      // ENOTEMPTY, and nothing of the user's is lost, since only an empty folder is removed.
      try {
        files.rmdirSync(target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      await placeStaging()
      hasStaging = false
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOTDIR') return occupied(target)
      return failure(message('start.main.cloneNotPlaced'), errorText(error))
    }
    return { status: 'cloned' }
  }

  const done = run().finally(() => {
    clearTimeout(killTimer)
    return removeStaging()
  })

  return {
    done,
    cancel() {
      if (stopped) return
      stopped = true
      signalGit('SIGTERM')
      killTimer = setTimeout(() => signalGit('SIGKILL'), killAfterMs)
    },
    abandon() {
      stopped = true
      // Waits for the kill: git must no longer hold files when the folder is removed below.
      if (child?.pid !== undefined) signalTreeNow(child.pid, 'SIGKILL')
      removeStagingNow()
    },
  }
}
