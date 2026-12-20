/**
 * The local endpoint that the hook commands post to. It listens on the loopback address only,
 * takes a payload only under the unguessable path of a session, and answers before anything is
 * done with it, so that claude never waits for Endurance.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface HookEndpoint {
  /** Only for this session. It holds the token, so it must not get to other users. */
  url: string
  /** From now on the endpoint is unknown. */
  release(): void
}

export interface HookReceiver {
  /** Starts listening with the first one. Rejects if that is not possible. */
  open(onPayload: (payload: unknown) => void): Promise<HookEndpoint>
  close(): Promise<void>
}

export interface HookReceiverOptions {
  /** The largest payload that is taken, in bytes. A tool result can be a whole file. */
  bodyLimit?: number
  /** How long a request may take to arrive. */
  requestTimeoutMs?: number
}

const defaultBodyLimit = 8 * 1024 * 1024
const connectionLimit = 64

export function createHookReceiver({
  bodyLimit = defaultBodyLimit,
  requestTimeoutMs = 5000,
}: HookReceiverOptions = {}): HookReceiver {
  /** What each session is told, by the path of its endpoint. */
  const sessions = new Map<string, (payload: unknown) => void>()
  let server: Server | null = null
  let listening: Promise<number> | null = null
  let host = ''

  function refuse(response: ServerResponse, status: number): void {
    response.writeHead(status, { Connection: 'close' }).end()
  }

  function deliver(path: string, body: Buffer): void {
    try {
      sessions.get(path)?.(JSON.parse(body.toString('utf8')))
    } catch (error) {
      // Without the payload and the message: both can hold prompts and file contents.
      console.warn(`A hook payload could not be taken (${error instanceof Error ? error.name : 'unknown'})`)
    }
  }

  function receive(request: IncomingMessage, response: ServerResponse): void {
    const path = request.url ?? ''
    // A web page names its origin, and one that got to this address by DNS names another host.
    const ours = request.headers.host === host && request.headers.origin === undefined
    if (request.method !== 'POST' || !ours || !sessions.has(path)) {
      refuse(response, 404)
      return
    }
    if (Number(request.headers['content-length'] ?? 0) > bodyLimit) {
      refuse(response, 413)
      return
    }
    let chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      if (size > bodyLimit) return
      size += chunk.length
      if (size <= bodyLimit) {
        chunks.push(chunk)
        return
      }
      chunks = []
      refuse(response, 413)
    })
    request.on('end', () => {
      if (size > bodyLimit) return
      response.writeHead(204).end()
      deliver(path, Buffer.concat(chunks))
    })
    request.on('error', () => {})
  }

  function listen(): Promise<number> {
    const created = createServer(
      {
        requestTimeout: requestTimeoutMs,
        headersTimeout: requestTimeoutMs,
        // How often the two limits above are looked at.
        connectionsCheckingInterval: Math.min(1000, requestTimeoutMs),
      },
      receive,
    )
    server = created
    created.maxConnections = connectionLimit
    return new Promise<number>((resolve, reject) => {
      created.once('error', reject)
      created.listen(0, '127.0.0.1', () => {
        created.off('error', reject)
        created.on('error', (error) => console.error(error))
        resolve((created.address() as AddressInfo).port)
      })
    })
  }

  return {
    async open(onPayload) {
      listening ??= listen().catch((error: unknown) => {
        listening = null
        throw error
      })
      host = `127.0.0.1:${await listening}`
      const path = `/${randomBytes(32).toString('hex')}`
      sessions.set(path, onPayload)
      return { url: `http://${host}${path}`, release: () => void sessions.delete(path) }
    },
    close() {
      sessions.clear()
      const closing = server
      server = null
      listening = null
      if (!closing) return Promise.resolve()
      closing.closeAllConnections()
      return new Promise<void>((resolve) => closing.close(() => resolve()))
    },
  }
}
