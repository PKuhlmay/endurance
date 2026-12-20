/**
 * The wire of the language server protocol, as little as the main process needs of it: the
 * `Content-Length` framing, and a look at the start of a message. A message that needs no
 * rewriting goes on as the text the server wrote (IDE-182): a completion list of a big project
 * is 1 to 8 MB, and parsing and writing it again took 15 to 60 ms of the main process per list.
 */

/** The largest body that is read; a header that asks for more is taken for garbage. */
const maxBodyBytes = 512 * 1024 * 1024

const headerEnd = Buffer.from('\r\n\r\n')

/** One message with its header, ready to be written to a server. */
export const frame = (body: string): string => `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`

/**
 * Cuts what a server writes to stdout into the texts of its messages. The chunks come in any
 * size and are not joined until a message is complete: a list of 8 MB arrives in a hundred
 * pieces, and joining after each one would copy it a hundred times.
 */
export class MessageFrames {
  /** Bytes behind the last message, while no header has been read for them. */
  private pending: Buffer = Buffer.alloc(0)
  /** The pieces of the body that is being read, and what it needs in total. */
  private body: Buffer[] = []
  private bodyLength: number | null = null
  private received = 0

  constructor(
    private readonly onMessage: (raw: string) => void,
    private readonly onProblem: (text: string) => void,
  ) {}

  push(chunk: Buffer): void {
    if (this.bodyLength === null) {
      this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    } else {
      this.body.push(chunk)
      this.received += chunk.length
    }
    this.drain()
  }

  /** Hands over every message that is complete now. */
  private drain(): void {
    for (;;) {
      if (this.bodyLength === null) {
        const end = this.pending.indexOf(headerEnd)
        if (end < 0) return
        const header = this.pending.subarray(0, end).toString('latin1')
        const length = /^content-length:\s*(\d+)\s*$/im.exec(header)?.[1]
        const rest = this.pending.subarray(end + headerEnd.length)
        if (length === undefined || Number(length) > maxBodyBytes) {
          // Nothing says where the next message begins: this one is lost, the stream goes on.
          this.onProblem(`a message header without a usable Content-Length: ${header.slice(0, 80)}`)
          this.pending = rest
          continue
        }
        this.bodyLength = Number(length)
        this.body = [rest]
        this.received = rest.length
        this.pending = Buffer.alloc(0)
      }
      if (this.received < this.bodyLength) return
      const all = this.body.length === 1 ? (this.body[0] ?? Buffer.alloc(0)) : Buffer.concat(this.body)
      const length = this.bodyLength
      this.bodyLength = null
      this.body = []
      this.received = 0
      this.pending = all.subarray(length)
      this.onMessage(all.toString('utf8', 0, length))
    }
  }
}

/** What of a JSON-RPC message decides where it goes. */
export interface Rpc {
  id?: number | string | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { message?: string }
}

/**
 * `{"jsonrpc":"2.0",`, then an optional id, then a method (not followed by an id: that would be
 * another order of keys), or `result`/`error` for an answer. This is how the servers of the app
 * (all built on vscode-jsonrpc) write every message.
 */
const startOfMessage =
  /^\{"jsonrpc":"2\.0",(?:"id":(-?\d+|"(?:[^"\\]|\\.)*"),)?(?:"method":"([^"\\]*)"(?!,"id":)|"(?:result|error)":)/

export interface Peeked {
  id: number | string | undefined
  method: string | undefined
  /** The whole message, if it had to be parsed to find out; the text is then not parsed again. */
  parsed: Rpc | null
}

/**
 * What a message is, from its first characters if it starts the way those servers write it, so
 * that its text is not parsed. Any other start (another order of keys, an `id` of null, sourcekit-lsp)
 * is parsed as a whole. Null if the text is no JSON object.
 */
export function peekMessage(raw: string): Peeked | null {
  const head = startOfMessage.exec(raw.length > 512 ? raw.slice(0, 512) : raw)
  if (head !== null) {
    const [, id, method] = head
    // An answer has an id, a notification has none; a start with neither is not one.
    if (id !== undefined || method !== undefined) {
      return {
        id: id === undefined ? undefined : id.startsWith('"') ? (JSON.parse(id) as string) : Number(id),
        method,
        parsed: null,
      }
    }
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const rpc = parsed as Rpc
    return { id: rpc.id ?? undefined, method: rpc.method, parsed: rpc }
  } catch {
    return null
  }
}
