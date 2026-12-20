import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy } from '../../src/main/window/content-security-policy'

function parse(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>()
  for (const part of policy.split(';')) {
    const [name = '', ...sources] = part.trim().split(/\s+/)
    if (name !== '') directives.set(name, sources)
  }
  return directives
}

describe('content security policy of the page', () => {
  const directives = parse(contentSecurityPolicy())

  it('allows nothing that it does not name', () => {
    expect(directives.get('default-src')).toEqual(["'none'"])
  })

  it('names every kind of load the page does, so that none depends on a default', () => {
    for (const name of ['connect-src', 'media-src', 'font-src', 'worker-src', 'img-src', 'script-src']) {
      expect(directives.has(name), name).toBe(true)
    }
  })

  it('lets the page reach nothing: no request, no media, no worker', () => {
    expect(directives.get('connect-src')).toEqual(["'none'"])
    expect(directives.get('media-src')).toEqual(["'none'"])
    expect(directives.get('worker-src')).toEqual(["'none'"])
    expect(directives.get('object-src')).toEqual(["'none'"])
    expect(directives.get('frame-src')).toEqual(["'none'"])
    expect(directives.get('frame-ancestors')).toEqual(["'none'"])
    expect(directives.get('base-uri')).toEqual(["'none'"])
    expect(directives.get('form-action')).toEqual(["'none'"])
  })

  it('runs scripts and fonts only from the app, and pictures also from data URLs', () => {
    expect(directives.get('script-src')).toEqual(["'self'"])
    expect(directives.get('font-src')).toEqual(["'self'"])
    expect(directives.get('img-src')).toEqual(["'self'", 'data:'])
  })

  it('has no way to run text as code', () => {
    expect(contentSecurityPolicy()).not.toMatch(/unsafe-eval|unsafe-hashes|wasm-unsafe-eval/)
    expect(directives.get('script-src')).not.toContain("'unsafe-inline'")
  })

  it('allows inline styles and nothing else inline: CodeMirror and Vue write style elements', () => {
    expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"])
  })

  it('names no file: or wildcard source anywhere', () => {
    expect(contentSecurityPolicy()).not.toMatch(/file:|\*/)
  })

  it('lets the page of the dev server reach that server for hot reload, and nothing else', () => {
    const dev = parse(contentSecurityPolicy('http://localhost:5173'))

    expect(dev.get('connect-src')).toEqual(["'self'", 'ws://localhost:5173'])
    expect(dev.get('script-src')).toEqual(["'self'"])
    expect(dev.get('media-src')).toEqual(["'none'"])
    expect(dev.get('worker-src')).toEqual(["'none'"])
  })
})
