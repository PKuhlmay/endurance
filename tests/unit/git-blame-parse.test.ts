import { describe, expect, it } from 'vitest'
import { parsePorcelain } from '../../src/main/git/blame-parse'

const first = 'a'.repeat(40)
const second = 'b'.repeat(40)
const none = '0'.repeat(40)

const header = (author: string, time: number, summary: string): string =>
  [
    `author ${author}`,
    `author-mail <${author.toLowerCase().replace(/ /g, '.')}@example.invalid>`,
    `author-time ${time}`,
    'author-tz +0100',
    `committer ${author}`,
    `committer-time ${time}`,
    `summary ${summary}`,
    'filename a.txt',
  ].join('\n')

describe('parsePorcelain', () => {
  it('gives each line its commit, with the headers that only the first line of a commit carries', () => {
    const output = [
      `${first} 1 1 2`,
      header('Ada Lovelace', 1_700_000_000, 'Add the engine'),
      '\tone',
      `${first} 2 2`,
      '\ttwo',
      `${second} 1 3 1`,
      header('Grace', 1_700_100_000, 'Fix: the second line'),
      '\tthree',
      `${first} 3 4`,
      '\tfour',
      '',
    ].join('\n')

    expect(parsePorcelain(output)).toEqual({
      commits: [
        { id: first, author: 'Ada Lovelace', time: 1_700_000_000, summary: 'Add the engine' },
        { id: second, author: 'Grace', time: 1_700_100_000, summary: 'Fix: the second line' },
      ],
      lines: [0, 0, 1, 0],
    })
  })

  it('does not cut an emoji in the name of an author in two (IDE-151)', () => {
    const name = `${'a'.repeat(198)}😀zzz`
    const output = [`${first} 1 1 1`, header(name, 1_700_000_000, 'init'), '\tone', ''].join('\n')

    const { commits } = parsePorcelain(output)

    expect(commits[0]?.author).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(commits[0]?.author.endsWith('…')).toBe(true)
  })

  it('leaves lines that no commit has empty, whoever git names as their author', () => {
    const output = [
      `${first} 1 1 1`,
      header('Ada', 1_700_000_000, 'init'),
      '\tone',
      `${none} 2 2 1`,
      header('Not Committed Yet', 1_700_200_000, 'Version of a.txt from a.txt'),
      '\ttwo',
      `${none} 3 3`,
      '\tthree',
      '',
    ].join('\n')

    const { commits, lines } = parsePorcelain(output)
    expect(commits.map((commit) => commit.id)).toEqual([first])
    expect(lines).toEqual([0, null, null])
  })

  it('does not take a line of the file for a header, however it looks', () => {
    const output = [
      `${first} 1 1 2`,
      header('Ada', 1_700_000_000, 'init'),
      `\t${second} 9 9 9`,
      `${first} 2 2`,
      '\tsummary not this one',
      '',
    ].join('\n')

    const { commits, lines } = parsePorcelain(output)
    expect(commits).toHaveLength(1)
    expect(commits[0]?.summary).toBe('init')
    expect(lines).toEqual([0, 0])
  })

  it('keeps names and summaries with spaces, and a summary that is empty', () => {
    const output = [
      `${first} 1 1 1`,
      'author  Jean Luc  ',
      'author-time 5',
      'summary',
      'filename a.txt',
      '\tone',
      '',
    ].join('\n')

    expect(parsePorcelain(output).commits).toEqual([
      { id: first, author: ' Jean Luc  ', time: 5, summary: '' },
    ])
  })

  it('is empty for an empty file', () => {
    expect(parsePorcelain('')).toEqual({ commits: [], lines: [] })
  })

  it('reads ids of 64 digits (SHA-256 repositories)', () => {
    const long = 'c'.repeat(64)
    const output = [`${long} 1 1 1`, header('Ada', 1, 'init'), '\tone', ''].join('\n')
    expect(parsePorcelain(output).lines).toEqual([0])
  })
})
