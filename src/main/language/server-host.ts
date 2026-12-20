/*
 * The program that every script server runs through (IDE-140). The main process starts it in a
 * utility process, the only way to run a script of its own while the fuse `RunAsNode` is off:
 * `server-host.js <server script> <arguments>` runs the script as if it had been started itself.
 * Electron builds it as an entry of its own (`electron.vite.config.ts`), and Node can run the
 * source as it is, which is what the tests do.
 *
 * What the fuse takes away is Electron's binary as Node, and vtsls needs that for the tsserver
 * that it starts (`child_process.fork` of `tsserver.js`, which Electron refuses without the
 * fuse). So `fork` is replaced here: tsserver runs in a worker thread of this process, and talks
 * to vtsls over the thread's message port instead of the IPC channel of a child process. It is
 * the same program, the same messages, and one process fewer.
 */
import childProcess, { type ForkOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'

/** The entry of the thread that runs tsserver: this file. */
const self = fileURLToPath(import.meta.url)

/** The `--max-old-space-size` that vtsls passes for `typescript.tsserver.maxTsServerMemory`. */
function heapLimitOf(execArgv: readonly string[] | undefined): number | undefined {
  for (const arg of execArgv ?? []) {
    const match = /^--max-old-space-size=(\d+)$/.exec(arg)
    if (match?.[1] !== undefined) return Number(match[1])
  }
  return undefined
}

/**
 * The part of a child process that vtsls uses of the tsserver it forked (`IpcChildServerProcess`):
 * `send`, the `message`, `error` and `exit` events, and `kill`.
 */
function forkTsserver(modulePath: string, args: readonly string[] = [], options: ForkOptions = {}): EventEmitter {
  if (!/[\\/]tsserver\.js$/.test(modulePath)) {
    throw new Error(`Only tsserver is started from a language server, not ${modulePath}`)
  }
  const maxOldGenerationSizeMb = heapLimitOf(options.execArgv)
  const worker = new Worker(self, {
    workerData: { tsserver: modulePath },
    argv: [...args],
    env: options.env ?? process.env,
    ...(maxOldGenerationSizeMb === undefined ? {} : { resourceLimits: { maxOldGenerationSizeMb } }),
  })
  const child = new EventEmitter()
  worker.on('message', (message: unknown) => child.emit('message', message))
  worker.on('error', (error) => child.emit('error', error))
  worker.on('exit', (code) => {
    child.emit('exit', code, null)
    child.emit('close', code, null)
  })
  return Object.assign(child, {
    pid: worker.threadId,
    send: (message: unknown): boolean => {
      worker.postMessage(message)
      return true
    },
    kill: (): boolean => {
      void worker.terminate()
      return true
    },
  })
}

/**
 * tsserver on Windows asks `watchGuard.js`, run as a program of its own, whether watching a
 * folder crashes the process that tries it. That program cannot be started from here, so the
 * answer is the one it gives unless it crashes: fine.
 */
function execFileSyncWithoutGuard(real: typeof childProcess.execFileSync) {
  return (file: string, args?: readonly string[], options?: object): unknown =>
    file === process.execPath && /[\\/]watchGuard\.js$/.test(args?.[0] ?? '')
      ? Buffer.alloc(0)
      : (real as (...all: unknown[]) => unknown)(file, args, options)
}

function runServer(): void {
  // `process.argv` is [binary, this file, the server's script, the server's arguments…].
  const [, , script] = process.argv
  if (script === undefined) throw new Error('No server script given')
  process.argv.splice(1, 1)
  Reflect.set(childProcess, 'fork', forkTsserver)
  Reflect.set(childProcess, 'execFileSync', execFileSyncWithoutGuard(childProcess.execFileSync))
  createRequire(script)(script)
}

/** The worker thread: tsserver, with the channel it expects of a forked process (`--useNodeIpc`). */
function runTsserver(): void {
  const port = parentPort
  const { tsserver } = workerData as { tsserver: string }
  if (port === null) return
  Object.assign(process, {
    send: (message: unknown): boolean => {
      port.postMessage(message)
      return true
    },
  })
  port.on('message', (message: unknown) => (process as NodeJS.EventEmitter).emit('message', message))
  createRequire(tsserver)(tsserver)
}

if (isMainThread) runServer()
else runTsserver()
