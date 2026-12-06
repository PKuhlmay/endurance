import { describe, expect, it } from 'vitest'
import { appendixFor, ignoreLine } from '../../src/main/git/gitignore'

describe('the line for a path', () => {
  it('is anchored at the top of the repository, and a folder ends in a slash', () => {
    expect(ignoreLine('secret.env', false)).toBe('/secret.env')
    expect(ignoreLine('src/generated/api.ts', false)).toBe('/src/generated/api.ts')
    expect(ignoreLine('dist', true)).toBe('/dist/')
    expect(ignoreLine('packages/app/out', true)).toBe('/packages/app/out/')
  })

  it('masks what has a meaning in a pattern', () => {
    expect(ignoreLine('#notes.txt', false)).toBe('/\\#notes.txt')
    expect(ignoreLine('!keep.txt', false)).toBe('/\\!keep.txt')
    expect(ignoreLine('a*b?.log', false)).toBe('/a\\*b\\?.log')
    expect(ignoreLine('data[1].json', false)).toBe('/data\\[1].json')
    expect(ignoreLine('back\\slash', false)).toBe('/back\\\\slash')
    expect(ignoreLine('src/#tmp/[x]', true)).toBe('/src/\\#tmp/\\[x]/')
  })

  it('masks spaces at the end, and only those', () => {
    expect(ignoreLine('trailing ', false)).toBe('/trailing\\ ')
    expect(ignoreLine('two  ', false)).toBe('/two\\ \\ ')
    expect(ignoreLine('my file.txt', false)).toBe('/my file.txt')
    expect(ignoreLine(' leading', false)).toBe('/ leading')
    // The slash ends the name: the space is not at the end of the line.
    expect(ignoreLine('folder ', true)).toBe('/folder /')
  })

  it('keeps other characters as they are', () => {
    expect(ignoreLine('übersicht/ß.txt', false)).toBe('/übersicht/ß.txt')
    expect(ignoreLine('a\tb', false)).toBe('/a\tb')
  })

  it('refuses a name with a line break, which would be a second line', () => {
    expect(ignoreLine('a\nb', false)).toBeNull()
    expect(ignoreLine('a\rb', false)).toBeNull()
    expect(ignoreLine('dir\n!important/', true)).toBeNull()
  })
})

describe('what is appended to a .gitignore', () => {
  it('is the line and a line break, for a file that ends in one', () => {
    expect(appendixFor('node_modules/\n', '/dist/')).toBe('/dist/\n')
  })

  it('is the line alone for an empty or missing file', () => {
    expect(appendixFor('', '/dist/')).toBe('/dist/\n')
  })

  it('first ends the last line, if the file does not', () => {
    expect(appendixFor('node_modules/', '/dist/')).toBe('\n/dist/\n')
  })

  it('uses the line break the file has', () => {
    expect(appendixFor('a\r\nb\r\n', '/dist/')).toBe('/dist/\r\n')
    expect(appendixFor('a\r\nb', '/dist/')).toBe('\r\n/dist/\r\n')
    expect(appendixFor('a\nb\r\n', '/dist/')).toBe('/dist/\n')
  })

  it('is nothing if the line is there already', () => {
    expect(appendixFor('a\n/dist/\nb\n', '/dist/')).toBeNull()
    expect(appendixFor('/dist/', '/dist/')).toBeNull()
    expect(appendixFor('a\r\n/dist/\r\n', '/dist/')).toBeNull()
  })

  it('does not take a similar line for the same one', () => {
    expect(appendixFor('/dist\n', '/dist/')).toBe('/dist/\n')
    expect(appendixFor('dist/\n', '/dist/')).toBe('/dist/\n')
    expect(appendixFor('/dist/ \n', '/dist/')).toBe('/dist/\n')
    expect(appendixFor('# /dist/\n', '/dist/')).toBe('/dist/\n')
  })
})
