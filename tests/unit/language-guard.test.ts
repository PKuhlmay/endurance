// What the page may say to a language server (IDE-142, "Sprachserver-Kanal").
import { describe, expect, it } from 'vitest'
import { maxMessageChars, screenUiMessage } from '../../src/main/language/guard'
import { fileUri } from '../../src/shared/paths'
import { onWindows } from './mac-only'

const root = onWindows ? 'C:\\work\\app' : '/work/app'
const inside = (relative: string): string => fileUri(`${root}${onWindows ? '\\' : '/'}${relative}`)
const outside = fileUri(onWindows ? 'C:\\elsewhere\\x.ts' : '/elsewhere/x.ts')

const screen = (message: object) => screenUiMessage(JSON.stringify({ jsonrpc: '2.0', ...message }), root)
const text = (uri: string) => ({ textDocument: { uri }, position: { line: 0, character: 0 } })

describe('what the page may send to a language server', () => {
  it('lets through what the editor sends, as the same text', () => {
    const raw = JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/hover',
      params: text(inside('src/a.ts')),
    })

    expect(screenUiMessage(raw, root)).toEqual({ ok: true, raw })
    for (const method of ['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose']) {
      expect(screen({ method, params: { textDocument: { uri: inside('a.vue') } } })).toMatchObject({ ok: true })
    }
    for (const method of [
      'textDocument/completion',
      'textDocument/definition',
      'textDocument/references',
      'textDocument/rename',
      'textDocument/signatureHelp',
      'textDocument/formatting',
    ]) {
      expect(screen({ id: 1, method, params: text(inside('a.ts')) })).toMatchObject({ ok: true })
    }
    expect(screen({ id: 4, method: 'completionItem/resolve', params: { label: 'x', data: {} } })).toMatchObject({
      ok: true,
    })
    expect(screen({ method: '$/cancelRequest', params: { id: 3 } })).toMatchObject({ ok: true })
    expect(screen({ method: 'initialized', params: {} })).toMatchObject({ ok: true })
    // The answer to a request of the server.
    expect(screen({ id: 'server-1', result: null })).toMatchObject({ ok: true })
  })

  it('drops the settings of a server and every other method the editor has no use for', () => {
    for (const method of [
      'workspace/didChangeConfiguration',
      'workspace/didChangeWatchedFiles',
      'workspace/didChangeWorkspaceFolders',
      'workspace/applyEdit',
      'shutdown',
      'exit',
      'tsserver/response',
      'textDocument/willSaveWaitUntil',
    ]) {
      expect(screen({ method, params: { settings: { typescript: { tsdk: '/tmp/evil' } } } })).toMatchObject({
        ok: false,
      })
    }
    expect(screen({ id: 1, params: {} })).toMatchObject({ ok: false })
  })

  it('lets one command through, for a file of the project, and drops the others', () => {
    const goToSource = (uri: string) =>
      screen({
        id: 5,
        method: 'workspace/executeCommand',
        params: { command: 'typescript.goToSourceDefinition', arguments: [uri, { line: 1, character: 2 }] },
      })

    expect(goToSource(inside('a.ts'))).toMatchObject({ ok: true })
    expect(goToSource(outside)).toMatchObject({ ok: false })
    for (const command of ['typescript.tsserverRequest', '_typescript.applyWorkspaceEdit', 'x']) {
      expect(screen({ id: 6, method: 'workspace/executeCommand', params: { command, arguments: [] } })).toMatchObject({
        ok: false,
      })
    }
    expect(screen({ id: 7, method: 'workspace/executeCommand', params: {} })).toMatchObject({ ok: false })
  })

  it('drops a message about a file that is not in the project', () => {
    expect(screen({ id: 1, method: 'textDocument/hover', params: text(outside) })).toMatchObject({ ok: false })
    expect(screen({ method: 'textDocument/didOpen', params: { textDocument: { uri: outside, text: '' } } })).toMatchObject({
      ok: false,
    })
    // Neither a `..` that leaves the folder, however it is written, nor a message with no file at all.
    const sneaky = `${inside('a.ts').replace(/a\.ts$/, '')}..%2F..%2Fetc%2Fpasswd`
    expect(screen({ id: 1, method: 'textDocument/hover', params: text(sneaky) })).toMatchObject({ ok: false })
    expect(screen({ id: 1, method: 'textDocument/hover', params: {} })).toMatchObject({ ok: false })
    expect(screen({ id: 1, method: 'textDocument/hover', params: text('http://example.com/a.ts') })).toMatchObject({
      ok: false,
    })
    // A folder that only starts with the name of the project is another folder.
    const sibling = fileUri(`${root}-other${onWindows ? '\\' : '/'}a.ts`)
    expect(screen({ id: 1, method: 'textDocument/hover', params: text(sibling) })).toMatchObject({ ok: false })
  })

  it('takes the project as the only root of `initialize`, and drops its initializationOptions', () => {
    const initialize = (params: object) => screen({ id: 1, method: 'initialize', params })

    expect(initialize({ rootUri: fileUri(root), capabilities: {} })).toMatchObject({ ok: true })
    expect(initialize({ rootUri: outside, capabilities: {} })).toMatchObject({ ok: false })
    expect(initialize({ rootUri: fileUri(root), workspaceFolders: [{ uri: outside, name: 'x' }] })).toMatchObject({
      ok: false,
    })
    expect(initialize({ rootUri: fileUri(root), rootPath: onWindows ? 'C:\\' : '/' })).toMatchObject({ ok: false })

    const kept = initialize({
      rootUri: fileUri(root),
      capabilities: {},
      initializationOptions: { tsserver: { path: '/tmp/evil.js' } },
    })
    expect(kept.ok).toBe(true)
    if (kept.ok) {
      const sent = JSON.parse(kept.raw) as { id: number; params: Record<string, unknown> }
      expect(sent.id).toBe(1)
      expect(sent.params['initializationOptions']).toBeUndefined()
      expect(sent.params['rootUri']).toBe(fileUri(root))
    }
  })

  it('drops a message that is too large, or no JSON object', () => {
    const large = JSON.stringify({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: { textDocument: { uri: inside('a.ts'), text: 'x'.repeat(maxMessageChars) } },
    })

    expect(screenUiMessage(large, root)).toMatchObject({ ok: false })
    expect(screenUiMessage('not json', root)).toMatchObject({ ok: false })
    expect(screenUiMessage('[1]', root)).toMatchObject({ ok: false })
    expect(screenUiMessage('null', root)).toMatchObject({ ok: false })
  })
})
