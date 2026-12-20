import { spawn } from 'node:child_process'
import type { Env } from '../environment/shell-env'
import { programFile, type Platform } from '../platform'

/** Runs ripgrep without a shell, and reads its output one record at a time. */

export interface RipgrepRun {
  args: string[]
  cwd: string
  env: Readonly<Env>
  /** The byte that ends a record. */
  separator: number
  maxRecordBytes: number
  timeoutMs: number
  /** Aborting kills ripgrep at once. */
  signal: AbortSignal
  /** Return false once enough was found; ripgrep is then stopped. */
  onRecord(record: Buffer): boolean
  /** A record longer than the limit. Only its beginning is handed over; the rest is dropped. */
  onLongRecord(beginning: Buffer): void
  platform?: Platform
}

export interface RipgrepEnd {
  /** The exit code, or null if ripgrep did not end by itself. */
  code: number | null
  spawnError: NodeJS.ErrnoException | null
  /** The start of what ripgrep complained about. */
  messages: string
  timedOut: boolean
}

const keptBeginningBytes = 4096
const keptMessageLength = 4096

/** The user's own settings for ripgrep could make it follow links or search ignored files. */
const searchEnvironment = (env: Readonly<Env>): Env => {
  const own = { ...env }
  delete own.RIPGREP_CONFIG_PATH
  return own
}

/** Never rejects. Resolves once ripgrep has ended, also after it was killed. */
export function runRipgrep(run: RipgrepRun): Promise<RipgrepEnd> {
  const program = programFile('rg', run.env, run.platform)
  if (program === null) {
    const spawnError = Object.assign(new Error('rg is not in the PATH'), { code: 'ENOENT' })
    return Promise.resolve({ code: null, spawnError, messages: '', timedOut: false })
  }
  return new Promise((resolve) => {
    const child = spawn(program, run.args, {
      cwd: run.cwd,
      env: searchEnvironment(run.env),
      // Without an input, or ripgrep would search that instead of the folder.
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let parts: Buffer[] = []
    let size = 0
    let tooLong = false
    let stopped = false
    let timedOut = false
    let messages = ''
    let spawnError: NodeJS.ErrnoException | null = null

    const stop = (): void => {
      stopped = true
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, run.timeoutMs)
    run.signal.addEventListener('abort', stop)
    if (run.signal.aborted) stop()

    function add(part: Buffer): void {
      if (tooLong) return
      size += part.length
      parts.push(part)
      if (size <= run.maxRecordBytes) return
      tooLong = true
      run.onLongRecord(Buffer.concat(parts).subarray(0, keptBeginningBytes))
      parts = []
    }
    function endRecord(): void {
      if (!tooLong && size > 0 && !run.onRecord(Buffer.concat(parts))) stop()
      parts = []
      size = 0
      tooLong = false
    }

    child.stdout.on('data', (chunk: Buffer) => {
      let from = 0
      for (let end = chunk.indexOf(run.separator); !stopped; ) {
        if (end < 0) {
          add(chunk.subarray(from))
          return
        }
        add(chunk.subarray(from, end))
        endRecord()
        from = end + 1
        end = chunk.indexOf(run.separator, from)
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (messages.length < keptMessageLength) messages += chunk
    })
    child.on('error', (error) => {
      spawnError = error
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      run.signal.removeEventListener('abort', stop)
      resolve({
        code: stopped || spawnError !== null ? null : code,
        spawnError,
        messages: messages.slice(0, keptMessageLength),
        timedOut,
      })
    })
  })
}
