import { describe, expect, it } from 'vitest'
import { parseRefs } from '../../src/main/git/log-refs'
import { maxLogRefs } from '../../src/shared/git-log'

describe('reading the refs of a commit from `%D` with --decorate=full', () => {
  it('has none for a commit that no ref points at', () => {
    expect(parseRefs('')).toEqual([])
  })

  it('tells a tag, a local branch and a remote branch apart', () => {
    expect(
      parseRefs('tag: refs/tags/v1.0.0, refs/heads/feature, refs/remotes/origin/feature'),
    ).toEqual([
      { kind: 'tag', name: 'v1.0.0', head: false },
      { kind: 'branch', name: 'feature', head: false },
      { kind: 'remote', name: 'origin/feature', head: false },
    ])
  })

  it('takes HEAD and its branch as one: the branch that HEAD is on', () => {
    expect(parseRefs('HEAD -> refs/heads/main, refs/remotes/origin/main')).toEqual([
      { kind: 'branch', name: 'main', head: true },
      { kind: 'remote', name: 'origin/main', head: false },
    ])
  })

  it('gives a detached HEAD a label of its own', () => {
    expect(parseRefs('HEAD, tag: refs/tags/v2.0.0')).toEqual([
      { kind: 'detached', name: 'HEAD', head: true },
      { kind: 'tag', name: 'v2.0.0', head: false },
    ])
  })

  it('leaves out the pointer origin/HEAD, however the remote is called', () => {
    expect(
      parseRefs('refs/remotes/origin/HEAD, refs/remotes/origin/main, refs/remotes/a/b/HEAD'),
    ).toEqual([{ kind: 'remote', name: 'origin/main', head: false }])
  })

  it('keeps the slashes and commas of names, and tag names that look like other refs', () => {
    expect(
      parseRefs(
        'refs/heads/feature/IDE-69/refs, tag: refs/tags/release/1,2, refs/remotes/upstream/fix/a/b, tag: refs/tags/refs/heads/main',
      ),
    ).toEqual([
      { kind: 'tag', name: 'refs/heads/main', head: false },
      { kind: 'tag', name: 'release/1,2', head: false },
      { kind: 'branch', name: 'feature/IDE-69/refs', head: false },
      { kind: 'remote', name: 'upstream/fix/a/b', head: false },
    ])
  })

  it('does not take a branch for a remote branch because of its name', () => {
    expect(parseRefs('refs/heads/origin/main')).toEqual([
      { kind: 'branch', name: 'origin/main', head: false },
    ])
  })

  it('ignores what is no tag, branch or remote branch, such as the stash', () => {
    expect(parseRefs('refs/stash, refs/pull/1/head, refs/heads/main')).toEqual([
      { kind: 'branch', name: 'main', head: false },
    ])
  })

  it('puts HEAD first, then tags, branches and remote branches, each by name', () => {
    expect(
      parseRefs(
        'refs/remotes/origin/b, refs/heads/z, tag: refs/tags/v2, refs/heads/a, HEAD -> refs/heads/main, tag: refs/tags/v1',
      ).map(({ name }) => name),
    ).toEqual(['main', 'v1', 'v2', 'a', 'z', 'origin/b'])
  })

  it('cuts off the refs of a commit that has very many, and very long names', () => {
    const many = Array.from({ length: maxLogRefs + 50 }, (_, n) => `tag: refs/tags/t${n}`).join(', ')
    expect(parseRefs(many)).toHaveLength(maxLogRefs)

    const [long] = parseRefs(`refs/heads/${'x'.repeat(500)}`)
    expect(long?.name).toHaveLength(201)
    expect(long?.name.endsWith('…')).toBe(true)
  })
})
