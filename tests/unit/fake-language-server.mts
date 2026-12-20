// A stand-in for vtsls, started with Node by the tests of the language domain. It speaks the LSP
// over stdin and stdout, and tells what it received through `fake/received` notifications, so
// that a test sees what the main process let through. `FAKE_CRASH_ON_START=1` ends it at once.

interface Rpc {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
}

function rawSend(body: string): void {
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

function send(message: Omit<Rpc, 'jsonrpc'>): void {
  rawSend(JSON.stringify({ jsonrpc: '2.0', ...message }))
}

if (process.env.FAKE_CRASH_ON_START === '1') process.exit(3)

let nextRequest = 1
let lateOnShutdown = false
/** What the client answered to the requests this server made. */
const answers: Record<string, unknown> = {}

function request(method: string, params: unknown): void {
  const id = `server-${nextRequest++}`
  answers[id] = method
  send({ id, method, params })
}

function handle(message: Rpc): void {
  const { id, method, params } = message
  if (method === undefined) {
    // An answer to one of the requests above.
    if (id !== undefined) send({ method: 'fake/answer', params: { to: answers[id], result: message.result } })
    return
  }
  if (method !== 'initialize' || id === undefined) {
    send({ method: 'fake/received', params: { method, params } })
  }
  if (method === 'initialize' && id !== undefined) {
    send({ method: 'fake/initialize', params })
    request('workspace/configuration', {
      items: [{ section: 'vtsls.typescript' }, { section: 'typescript.tsserver' }, {}],
    })
    request('client/registerCapability', { registrations: [] })
    send({ method: 'window/logMessage', params: { type: 1, message: 'Command setContext not found' } })
    send({ method: 'window/logMessage', params: { type: 1, message: 'something went wrong' } })
    send({ id, result: { capabilities: { textDocumentSync: 2 } } })
  } else if (method === 'fake/raw' && id !== undefined) {
    // Text with spaces that JSON.stringify would not write, as a notification and as the answer.
    rawSend('{"jsonrpc":"2.0","method":"fake/spaced","params":{"a":  1,  "b": [ 1, 2 ], "é": "ü"}}')
    rawSend(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":{"a":  1,  "é": "ü"}}`)
  } else if (method === 'fake/stderr') {
    // Pieces of the error output, which a reader may get cut anywhere.
    const { chunks } = params as { chunks: string[] }
    chunks.forEach((chunk, index) => setTimeout(() => process.stderr.write(chunk), index * 40))
  } else if (method === 'fake/askApplyEdit') {
    request('workspace/applyEdit', { label: 'a code action', edit: { changes: {} } })
  } else if (method === 'fake/lateOnShutdown') {
    lateOnShutdown = true
  } else if (method === 'shutdown' && id !== undefined) {
    // A process that is being ended can still say something (a late diagnostic).
    if (lateOnShutdown) send({ method: 'fake/late', params: {} })
    send({ id, result: null })
  } else if (method === 'exit') {
    process.exit(0)
  } else if (method === 'fake/crash') {
    process.exit(1)
  } else if (method === 'fake/echo' && id !== undefined) {
    send({ id, result: params })
  } else if (method === 'textDocument/didOpen') {
    // A server spells the URI its own way: `@` becomes `%40`.
    const { textDocument } = params as { textDocument: { uri: string } }
    send({
      method: 'textDocument/publishDiagnostics',
      params: { uri: textDocument.uri.replace(/@/g, '%40'), diagnostics: [] },
    })
  }
}

let pending = Buffer.alloc(0)
process.stdin.on('data', (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk])
  for (;;) {
    const headerEnd = pending.indexOf('\r\n\r\n')
    if (headerEnd < 0) return
    const length = Number(/Content-Length: (\d+)/i.exec(pending.subarray(0, headerEnd).toString())?.[1])
    const bodyStart = headerEnd + 4
    if (pending.length < bodyStart + length) return
    const body = pending.subarray(bodyStart, bodyStart + length).toString()
    pending = pending.subarray(bodyStart + length)
    handle(JSON.parse(body) as Rpc)
  }
})
process.stdin.on('end', () => process.exit(0))
