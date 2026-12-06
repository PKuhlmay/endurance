import { describe, expect, it } from 'vitest'
import { parseIgnored } from '../../src/main/git/status-parse'
import { isIgnoredPath } from '../../src/renderer/src/git/ignored'

describe('the ignored paths that git lists', () => {
  it('drops the slash of a folder that is ignored as a whole, and the empty end', () => {
    expect(parseIgnored('.env\0node_modules/\0out/debug.log\0')).toEqual([
      '.env',
      'node_modules',
      'out/debug.log',
    ])
    expect(parseIgnored('')).toEqual([])
  })

  it('leaves out what git lists below a folder that it lists as a whole', () => {
    expect(parseIgnored('out/\0out/debug.log\0out/sub/a.log\0outer.log\0z.log\0')).toEqual([
      'out',
      'outer.log',
      'z.log',
    ])
  })

  it('keeps spaces and line breaks in names', () => {
    expect(parseIgnored('my dir/\0a\nb.log\0')).toEqual(['my dir', 'a\nb.log'])
  })
})

describe('whether a path is ignored', () => {
  const ignored = new Set(['/p/app/node_modules', '/p/app/.env', '/p/app/out/debug.log'])

  it('knows the path itself, and everything below a folder that is listed', () => {
    expect(isIgnoredPath(ignored, '/p/app/.env')).toBe(true)
    expect(isIgnoredPath(ignored, '/p/app/node_modules')).toBe(true)
    expect(isIgnoredPath(ignored, '/p/app/node_modules/pkg/lib/index.js')).toBe(true)
    expect(isIgnoredPath(ignored, '/p/app/out/debug.log')).toBe(true)
  })

  it('does not take a neighbor or a parent for ignored', () => {
    expect(isIgnoredPath(ignored, '/p/app/node_modules_old/a.js')).toBe(false)
    expect(isIgnoredPath(ignored, '/p/app/out')).toBe(false)
    expect(isIgnoredPath(ignored, '/p/app/out/other.log')).toBe(false)
    expect(isIgnoredPath(ignored, '/p/app/.env.example')).toBe(false)
    expect(isIgnoredPath(ignored, '/p/app')).toBe(false)
    expect(isIgnoredPath(new Set(), '/p/app/a.ts')).toBe(false)
  })
})
