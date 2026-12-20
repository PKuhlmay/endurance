import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { LaunchSpec } from './servers'
import { pipeArguments, serverNamePrefix, type ServerProcess } from './server-process'

/** What the main process uses of Electron's `UtilityProcess`. */
export interface UtilityHandle {
  readonly pid?: number | undefined
  readonly stdout: NodeJS.ReadableStream | null
  readonly stderr: NodeJS.ReadableStream | null
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}

export interface UtilityRuntime {
  /** `utilityProcess.fork` of Electron; a test brings a process of its own. */
  fork(
    module: string,
    args: string[],
    options: { cwd: string; env: Record<string, string>; serviceName: string; stdio: 'pipe' },
  ): UtilityHandle
  /** The script that every server is started through (`server-host.ts`). */
  host: string
  platform: NodeJS.Platform
}

/**
 * The process of a server that runs in a utility process, the only way to run a script of its
 * own with the fuse `RunAsNode` off (IDE-140). A utility process has no standard input, so the
 * server connects to a pipe that this class listens on (`--pipe=`), and what the rest of the
 * language domain reads and writes as `stdin` and `stdout` goes through that connection. What the
 * server prints on its own standard output and error is `stderr`, which the connection logs.
 *
 * The pipe is a socket in a folder that only this user can enter (a named pipe with a random name
 * on Windows), takes one connection, and is removed with the process.
 */
export class UtilityServer extends EventEmitter implements ServerProcess {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  private readonly folder: string | null = null
  private readonly listener: Server
  private handle: UtilityHandle | null = null
  private socket: Socket | null = null
  private finished = false

  constructor(
    private readonly spec: LaunchSpec,
    private readonly env: Readonly<Record<string, string | undefined>>,
    private readonly runtime: UtilityRuntime,
  ) {
    super()
    this.listener = createServer((socket) => this.connected(socket))
    try {
      let pipe: string
      if (runtime.platform === 'win32') {
        pipe = `\\\\.\\pipe\\endurance-language-${randomUUID()}`
      } else {
        // mkdtemp makes the folder for its owner alone. The path of a socket may be about 100
        // characters long, so the names are short.
        this.folder = mkdtempSync(join(tmpdir(), 'endurance-lsp-'))
        pipe = join(this.folder, 's')
      }
      this.listener.once('error', (error) => this.fail(error))
      this.listener.listen(pipe, () => this.fork(pipe))
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private fork(pipe: string): void {
    if (this.finished) return
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(this.env)) if (value !== undefined) env[key] = value
    // The command line of a utility process does not show which script it runs; `ps` with the
    // environment does (the E2E tests look for it).
    env['ENDURANCE_LANGUAGE_SERVER'] = basename(this.spec.script)
    let handle: UtilityHandle
    try {
      handle = this.runtime.fork(
        this.runtime.host,
        [this.spec.script, ...pipeArguments(this.spec.args, pipe)],
        { cwd: this.spec.cwd, env, serviceName: `${serverNamePrefix}${this.spec.label}`, stdio: 'pipe' },
      )
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
      return
    }
    this.handle = handle
    for (const stream of [handle.stdout, handle.stderr]) {
      stream?.on('data', (chunk: Buffer) => this.stderr.write(chunk))
    }
    handle.on('exit', (code) => this.finish(code, null))
  }

  private connected(socket: Socket): void {
    // One server, one connection: nobody else gets to talk to it.
    this.listener.close()
    this.socket = socket
    socket.on('error', () => undefined)
    this.stdin.pipe(socket)
    socket.pipe(this.stdout, { end: false })
  }

  /** The process could not be started: reported like the error event of a child process. */
  private fail(error: Error): void {
    if (this.finished) return
    this.finished = true
    this.cleanUp()
    // The caller attaches its listeners when this constructor has returned.
    setImmediate(() => {
      this.emit('error', error)
      this.emit('close')
    })
  }

  private finish(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.finished) return
    this.finished = true
    this.cleanUp()
    this.stdout.end()
    this.stderr.end()
    this.emit('exit', code, signal)
    setImmediate(() => this.emit('close'))
  }

  private cleanUp(): void {
    this.listener.close()
    this.socket?.destroy()
    if (this.folder !== null) rmSync(this.folder, { recursive: true, force: true })
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.finished) return
    const pid = this.handle?.pid
    if (this.handle === null) {
      // Not started yet: nothing to stop, and it must not start now.
      this.finish(null, signal)
    } else if (signal === 'SIGKILL' && pid !== undefined) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Already gone: its exit is reported.
      }
    } else {
      this.handle.kill()
    }
  }
}
