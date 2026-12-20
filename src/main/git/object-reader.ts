/**
 * Reads objects of a repository through one `git cat-file --batch` that stays alive (IDE-180):
 * the committed text of a file, a tree, a commit. Every other way costs a process per object.
 * It looks only. `cat-file` runs no filter and no text conversion, so what comes back is what
 * git stores.
 *
 * Requests are one line each, and a line cannot carry a line break: callers ask for ids and for
 * `<id>^{tree}`, `<id>^{commit}`, never for a path, so no name of a file can confuse the
 * protocol. A tree is walked by its entries (`entryAt`). Git itself sees new commits and a
 * changed HEAD: it resolves every name when it is asked.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import type { Env } from '../environment/shell-env'
import { hasProcessGroups, signalTree } from '../platform'

/** An object that git has. `content` is null if it was larger than the caller wanted. */
export interface GitObject {
  /** The full id. */
  oid: string
  type: string
  size: number
  content: Buffer | null
}

/** One entry of a tree. */
export interface TreeItem {
  /** "100644", "100755", "120000", "40000" (a folder) or "160000" (a submodule). */
  mode: string
  name: string
  oid: string
}

export interface ObjectReader {
  /**
   * The object that `spec` names: an id, optionally with `^{commit}` or `^{tree}`, or `HEAD`.
   * Null if there is none, or if the spec is ambiguous. Content larger than `maxBytes` is not
   * kept. Throws if git cannot be asked (not found, ended twice, too slow).
   */
  read(spec: string, maxBytes?: number): Promise<GitObject | null>
  /**
   * The entry of a tree that `path` leads to, walking down the folders, or null if there is
   * none; `undefined` if there is no such tree (no commit yet). Names are compared in the
   * composed Unicode form, as git writes them on a Mac.
   */
  entryAt(treeSpec: string, path: string): Promise<TreeItem | null | undefined>
  /** Ends the process once the requests that are under way are done. Later ones start it again. */
  close(): void
}

export interface ObjectReaderOptions {
  /** Everything before `cat-file`: the options and `-C <top>`. */
  args: string[]
  env: Readonly<Env>
  /** Ends the process for good, at once. */
  signal: AbortSignal
  /** How long a request may take. */
  timeoutMs?: number
}

const defaultTimeoutMs = 20_000
const keptErrorLength = 4 * 1024
/** Folders that were read, by id: an object never changes, so the answer cannot go stale. */
const maxCachedTrees = 64

const header = /^([0-9a-f]{40}|[0-9a-f]{64}) (\w+) (\d+)$/
const noObject = / (missing|ambiguous)$/

/** The process ended or was ended: asking a new one may work. */
class ProcessEnded extends Error {}
/** There is no git to run. */
class NotFound extends Error {}

/** Whether the error means that there is no git to run. */
export const isGitMissing = (error: unknown): boolean => error instanceof NotFound

interface Waiting {
  maxBytes: number
  resolve: (object: GitObject | null) => void
  reject: (error: Error) => void
}

/** The answer that is being read: its header, and how many bytes of content and line break follow. */
interface Incoming {
  oid: string
  type: string
  size: number
  keep: boolean
  remaining: number
}

export function createObjectReader({
  args,
  env,
  signal,
  timeoutMs = defaultTimeoutMs,
}: ObjectReaderOptions): ObjectReader {
  let child: ChildProcess | null = null
  let stderr = ''
  let closed = false
  let queued = 0
  let chain: Promise<unknown> = Promise.resolve()
  let waiting: Waiting | null = null
  let incoming: Incoming | null = null
  let chunks: Buffer[] = []
  let have = 0
  let timer: NodeJS.Timeout | undefined
  const trees = new Map<string, TreeItem[]>()

  function kill(): void {
    const old = child
    child = null
    if (old?.pid !== undefined) signalTree(old.pid, 'SIGTERM')
  }

  function fail(error: Error): void {
    clearTimeout(timer)
    const pending = waiting
    waiting = null
    incoming = null
    chunks = []
    have = 0
    pending?.reject(error)
  }

  signal.addEventListener('abort', () => {
    closed = true
    kill()
    fail(new ProcessEnded('cancelled'))
  })

  function indexOfLineBreak(): number {
    let offset = 0
    for (const chunk of chunks) {
      const at = chunk.indexOf(10)
      if (at >= 0) return offset + at
      offset += chunk.length
    }
    return -1
  }

  /** Takes `count` bytes from the front; the caller has seen that there are that many. */
  function consume(count: number, keep: boolean): Buffer {
    const parts: Buffer[] = []
    let need = count
    while (need > 0) {
      const first = chunks[0]
      if (first === undefined) break
      if (first.length <= need) {
        need -= first.length
        chunks.shift()
        if (keep) parts.push(first)
      } else {
        if (keep) parts.push(first.subarray(0, need))
        chunks[0] = first.subarray(need)
        need = 0
      }
    }
    have -= count
    return parts.length === 1 ? (parts[0] ?? Buffer.alloc(0)) : Buffer.concat(parts)
  }

  function answer(object: GitObject | null): void {
    clearTimeout(timer)
    const pending = waiting
    waiting = null
    incoming = null
    pending?.resolve(object)
  }

  /** Reads what the process printed: a header line, then the content and a line break. */
  function take(chunk: Buffer): void {
    chunks.push(chunk)
    have += chunk.length
    for (;;) {
      if (waiting === null) {
        // Nothing was asked: whatever this is, it is not for anyone.
        chunks = []
        have = 0
        return
      }
      if (incoming === null) {
        const end = indexOfLineBreak()
        if (end < 0) return
        const line = consume(end + 1, true).toString('utf8').slice(0, -1)
        const found = header.exec(line)
        if (found === null) {
          if (noObject.test(line)) {
            answer(null)
            continue
          }
          fail(new ProcessEnded(`Unexpected answer of git cat-file: ${line.slice(0, 200)}`))
          kill()
          return
        }
        const size = Number(found[3])
        incoming = {
          oid: found[1] ?? '',
          type: found[2] ?? '',
          size,
          keep: size <= waiting.maxBytes,
          remaining: size + 1,
        }
      }
      const { oid, type, size, keep } = incoming
      if (keep) {
        if (have < incoming.remaining) return
        const body = consume(incoming.remaining, true)
        answer({ oid, type, size, content: body.subarray(0, size) })
      } else {
        // A content that is not wanted is passed over without keeping it.
        const skipped = Math.min(incoming.remaining, have)
        consume(skipped, false)
        incoming.remaining -= skipped
        if (incoming.remaining > 0) return
        answer({ oid, type, size, content: null })
      }
    }
  }

  function start(): ChildProcess {
    const started = spawn('git', [...args, 'cat-file', '--batch'], {
      // Not the project's folder: a relative entry in PATH must not find a "git" in it.
      cwd: '/',
      env: { ...env },
      detached: hasProcessGroups(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    stderr = ''
    started.stderr?.setEncoding('utf8')
    started.stderr?.on('data', (text: string) => {
      stderr = (stderr + text).slice(-keptErrorLength)
    })
    started.stdout?.on('data', (data: Buffer) => {
      if (child === started) take(data)
    })
    started.stdin?.on('error', () => {})
    const ended = (error: Error): void => {
      if (child !== started) return
      child = null
      // What was asked of this process is not answered any more.
      fail(error)
    }
    started.on('error', (error: NodeJS.ErrnoException) =>
      ended(error.code === 'ENOENT' ? new NotFound(error.message) : new ProcessEnded(error.message)),
    )
    started.on('exit', () => ended(new ProcessEnded(stderr.trim() || 'git cat-file ended')))
    return started
  }

  /** One request on the process that is there, or on a new one. */
  function ask(spec: string, maxBytes: number): Promise<GitObject | null> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new ProcessEnded('cancelled'))
        return
      }
      let target: ChildProcess
      try {
        target = child ??= start()
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      waiting = { maxBytes, resolve, reject }
      timer = setTimeout(() => {
        kill()
        fail(new ProcessEnded('git cat-file took too long'))
      }, timeoutMs)
      target.stdin?.write(`${spec}\n`, (error) => {
        if (error && child === target) {
          kill()
          fail(new ProcessEnded(error.message))
        }
      })
    })
  }

  async function run(spec: string, maxBytes: number): Promise<GitObject | null> {
    try {
      return await ask(spec, maxBytes)
    } catch (error) {
      // A process that was killed or has crashed: once more, with a new one.
      if (!(error instanceof ProcessEnded) || signal.aborted) throw error
      return ask(spec, maxBytes)
    }
  }

  function read(spec: string, maxBytes = Number.MAX_SAFE_INTEGER): Promise<GitObject | null> {
    // A line break would end the request early and make the next line a request of its own.
    if (/[\n\0]/.test(spec)) return Promise.reject(new TypeError('Not a name of an object'))
    queued++
    const result = chain.then(() => run(spec, maxBytes))
    const settled = (): void => {
      queued--
      if (queued === 0 && closed) kill()
    }
    chain = result.then(settled, settled)
    return result
  }

  async function treeOf(oid: string): Promise<TreeItem[] | null> {
    const known = trees.get(oid)
    if (known) return known
    const object = await read(oid)
    if (object?.type !== 'tree' || object.content === null) return null
    const items = parseTree(object.content, oid.length === 64 ? 32 : 20)
    trees.set(oid, items)
    if (trees.size > maxCachedTrees) {
      const [oldest] = trees.keys()
      if (oldest !== undefined) trees.delete(oldest)
    }
    return items
  }

  async function entryAt(treeSpec: string, path: string): Promise<TreeItem | null | undefined> {
    const root = await read(treeSpec)
    if (root?.type !== 'tree' || root.content === null) return undefined
    let items: TreeItem[] | null = parseTree(root.content, root.oid.length === 64 ? 32 : 20)
    const parts = path.split('/')
    for (const [index, part] of parts.entries()) {
      const wanted = part.normalize('NFC')
      const item: TreeItem | undefined = items?.find((each) => each.name.normalize('NFC') === wanted)
      if (item === undefined) return null
      if (index === parts.length - 1) return item
      if (item.mode !== '40000') return null
      items = await treeOf(item.oid)
    }
    return null
  }

  return {
    read,
    entryAt,
    close() {
      closed = true
      if (queued === 0) kill()
    },
  }
}

/** A tree object: per entry "<mode> <name>\0" and the id in binary. */
export function parseTree(content: Buffer, idBytes: number): TreeItem[] {
  const items: TreeItem[] = []
  let at = 0
  while (at < content.length) {
    const space = content.indexOf(32, at)
    const nul = content.indexOf(0, space + 1)
    if (space < 0 || nul < 0 || nul + 1 + idBytes > content.length) break
    items.push({
      mode: content.subarray(at, space).toString('latin1'),
      name: content.subarray(space + 1, nul).toString('utf8'),
      oid: content.subarray(nul + 1, nul + 1 + idBytes).toString('hex'),
    })
    at = nul + 1 + idBytes
  }
  return items
}
