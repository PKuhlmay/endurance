// The framing and the look at the start of a message (IDE-182).
import { describe, expect, it } from 'vitest'
import { frame, MessageFrames, peekMessage } from '../../src/main/language/wire'

/** Everything that `chunks` hand over, and what they complained about. */
function read(chunks: Buffer[]): { messages: string[]; problems: string[] } {
  const messages: string[] = []
  const problems: string[] = []
  const frames = new MessageFrames((raw) => messages.push(raw), (problem) => problems.push(problem))
  for (const chunk of chunks) frames.push(chunk)
  return { messages, problems }
}

describe('the framing of messages', () => {
  const one = '{"jsonrpc":"2.0","method":"a","params":{"text":"grüße 日本 😀"}}'
  const two = '{"jsonrpc":"2.0","id":2,"result":null}'

  it('cuts two messages apart wherever the chunks end, also inside a character', () => {
    const wire = Buffer.from(frame(one) + frame(two))

    // Every way to cut the wire in two, and in single bytes.
    for (let cut = 0; cut <= wire.length; cut++) {
      expect(read([wire.subarray(0, cut), wire.subarray(cut)]).messages, `cut at ${cut}`).toEqual([one, two])
    }
    const bytes = Array.from(wire, (byte) => Buffer.from([byte]))
    expect(read(bytes).messages).toEqual([one, two])
  })

  it('takes many messages from one chunk, and a message of many megabytes from many chunks', () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 3, result: 'x'.repeat(3_000_000) })
    const wire = Buffer.from(frame(two) + frame(big) + frame(one))
    const chunks: Buffer[] = []
    for (let at = 0; at < wire.length; at += 65_536) chunks.push(wire.subarray(at, at + 65_536))

    expect(read(chunks).messages).toEqual([two, big, one])
    expect(read([Buffer.from(frame(one).repeat(500))]).messages).toHaveLength(500)
  })

  it('counts the length in bytes, and skips a header it cannot use', () => {
    const noLength = 'Content-Type: x\r\n\r\n'
    const wire = Buffer.from(noLength + frame(two))

    expect(read([wire])).toEqual({
      messages: [two],
      problems: [expect.stringContaining('Content-Length')],
    })
    expect(frame('é')).toBe('Content-Length: 2\r\n\r\né')
  })
})

describe('the look at the start of a message', () => {
  it('knows a request and an answer without parsing', () => {
    expect(peekMessage('{"jsonrpc":"2.0","id":7,"method":"workspace/configuration","params":{}}')).toEqual({
      id: 7,
      method: 'workspace/configuration',
      parsed: null,
    })
    expect(peekMessage('{"jsonrpc":"2.0","id":"hub:3","result":{"items":[]}}')).toEqual({
      id: 'hub:3',
      method: undefined,
      parsed: null,
    })
    expect(peekMessage('{"jsonrpc":"2.0","id":-1,"error":{"code":-32603,"message":"x"}}')).toMatchObject({
      id: -1,
      method: undefined,
      parsed: null,
    })
  })

  it('parses a start it does not know, with the same answer', () => {
    // Another order of keys, an id behind the method, an id of null, a different spelling.
    const unknown = [
      '{"jsonrpc":"2.0","method":"window/logMessage","params":{}}',
      '{"id":4,"jsonrpc":"2.0","result":1}',
      '{"jsonrpc":"2.0","method":"workspace/applyEdit","id":5,"params":{}}',
      // sourcekit-lsp promises no order of keys, so the id of a request can come last.
      '{"jsonrpc":"2.0","method":"workspace/applyEdit","params":{"edit":{}},"id":8}',
      '{"jsonrpc":"2.0","id":null,"error":{"code":1,"message":"x"}}',
      '{ "jsonrpc": "2.0", "id": 6, "result": 1 }',
      '{"jsonrpc":"2.0","method":"a\\"b","params":{}}',
    ]
    const peeked = unknown.map((raw) => peekMessage(raw))

    expect(peeked.map((each) => [each?.id, each?.method])).toEqual([
      [undefined, 'window/logMessage'],
      [4, undefined],
      [5, 'workspace/applyEdit'],
      [8, 'workspace/applyEdit'],
      [undefined, undefined],
      [6, undefined],
      [undefined, 'a"b'],
    ])
    expect(peeked.every((each) => each?.parsed !== null)).toBe(true)
  })

  it('says null for what is no JSON object', () => {
    for (const raw of ['', 'nope', '[1]', '7', 'null', '{"jsonrpc":"2.0",']) {
      expect(peekMessage(raw), raw).toBeNull()
    }
  })
})
