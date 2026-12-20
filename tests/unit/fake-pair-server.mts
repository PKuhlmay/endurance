// A stand-in for vtsls (`FAKE_ROLE=typescript`) or for the Vue server (`FAKE_ROLE=vue`), started
// with Node by the tests of the hub. Both tell what they saw as diagnostics of a file
// `file:///log/<event>`: the hub passes those on in the order they came, and that is how a
// test sees what happened inside the pair. The Vue server asks tsserver on `didOpen`, as the
// real one does, and tells what it got back.

interface Rpc {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

const role = process.env.FAKE_ROLE === 'vue' ? 'vue' : 'typescript'

function send(message: Omit<Rpc, 'jsonrpc'>): void {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message })
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

/** Shows up at the UI as the diagnostics of `file:///log/<event>`. */
function log(event: string, detail: unknown = null): void {
  send({
    method: 'textDocument/publishDiagnostics',
    params: {
      uri: `file:///log/${event}`,
      diagnostics: [{ message: JSON.stringify(detail), range: zero, severity: 3 }],
    },
  })
}

/** A diagnostic of a file the UI has open, with a text that says who wrote it. */
function publish(uri: string | undefined, message: string): void {
  send({
    method: 'textDocument/publishDiagnostics',
    params: { uri, diagnostics: [{ message, range: zero, severity: 1 }] },
  })
}

const zero = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
let statusCalls = 0

interface Params {
  textDocument?: { uri: string }
  command?: string
  arguments?: [string, unknown]
  id?: number | string
  data?: unknown
}

function handle(message: Rpc): void {
  const { id, method } = message
  const params = (message.params ?? {}) as Params
  if (method === undefined) return
  const answer = (result: unknown): void => send({ id, result })
  switch (method) {
    case 'initialize':
      log(`${role}-initialize`)
      answer({
        capabilities: {
          completionProvider:
            role === 'vue'
              ? { triggerCharacters: [':', '<'], resolveProvider: true }
              : { triggerCharacters: ['.', '<'], resolveProvider: true },
        },
      })
      return
    case 'workspace/executeCommand': {
      const [command = '', args] = params.arguments ?? []
      if (command === 'status' && process.env.FAKE_TS_SILENT === '1') {
        // tsserver that never answers.
        return
      }
      if (command === 'status') {
        statusCalls += 1
        log('typescript-status', statusCalls)
        // tsserver answers with its version only once it has started.
        answer(statusCalls >= 3 ? { body: { version: '1.0.0' } } : null)
      } else if (command === 'boom') {
        send({ id, error: { code: -32603, message: 'tsserver failed' } })
      } else if (command === 'empty') {
        answer({})
      } else {
        answer({ body: { echoed: [command, args] } })
      }
      return
    }
    case 'textDocument/didChange':
      // Only the Vue server has something new to say: the two lists replace one at a time.
      if (role === 'vue') publish(params.textDocument?.uri, 'vue two')
      return
    case 'textDocument/didOpen':
      log(`${role}-open`, params.textDocument?.uri)
      publish(params.textDocument?.uri, `${role} one`)
      if (role === 'vue') {
        if (process.env.FAKE_VUE_EXIT_ON_OPEN === '1') process.exit(1)
        // As the real server writes it on the wire: one array that holds the three.
        send({ method: 'tsserver/request', params: [[7, 'boom', {}]] })
        send({ method: 'tsserver/request', params: [[8, 'empty', {}]] })
        send({ method: 'tsserver/request', params: [[9, 'echo', { a: 1 }]] })
      }
      return
    case 'tsserver/response': {
      const [reply] = params as unknown as [[number, unknown]]
      log(`vue-response-${reply[0]}`, reply[1])
      return
    }
    case 'textDocument/completion':
      if (role === 'vue') {
        answer({
          isIncomplete: false,
          itemDefaults: { insertTextFormat: 2, commitCharacters: ['>'] },
          items: [{ label: 'vue-item', data: { from: 'vue' } }],
        })
      } else {
        answer({
          isIncomplete: true,
          itemDefaults: { editRange: zero, commitCharacters: ['.'] },
          items: [{ label: 'typescript-item', data: { from: 'typescript' } }],
        })
      }
      return
    case 'completionItem/resolve':
      answer({ ...params, detail: `resolved by ${role}` })
      return
    case 'textDocument/rename':
      if (role === 'vue' && process.env.FAKE_VUE_RENAME_FAILS === '1') {
        send({ id, error: { code: -32603, message: 'the Vue server cannot rename' } })
      } else {
        // On Windows a file has a drive, which VS Code's servers write as "c%3A".
        const drive = process.platform === 'win32' ? 'c%3A/' : ''
        answer({ changes: { [`file:///${drive}a%40b.ts`]: [{ range: zero, newText: role }] } })
      }
      return
    case 'textDocument/hover':
      if (role === 'vue' && process.env.FAKE_VUE_HOVER_FAILS === '1') {
        send({ id, error: { code: -32603, message: 'the Vue server cannot hover' } })
        return
      }
      answer({ contents: { kind: 'markdown', value: `hover of ${role}` } })
      return
    case 'textDocument/references':
      // Never answered: the test cancels it.
      return
    case '$/cancelRequest':
      log(`${role}-cancel`)
      return
    case 'shutdown':
      answer(null)
      return
    case 'exit':
      process.exit(0)
      return
    case 'fake/crash':
      process.exit(1)
      return
    default:
      if (id !== undefined) answer(null)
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
