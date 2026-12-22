import { describe, expect, it } from 'vitest'
import {
  buildChangeTree,
  folderCheckState,
  folderCheckStates,
  selectionToDiscard,
  visibleRows,
  type ChangeRow,
  type TreeNode,
} from '../../src/renderer/src/git/change-tree'
import { isCheckable, type GitChange, type GitChangeKind } from '../../src/shared/git'

const root = '/p/app'

const change = (
  path: string,
  kind: GitChangeKind = 'modified',
  extra: Partial<GitChange> = {},
): GitChange => ({ path: `${root}/${path}`, originalPath: null, kind, repository: null, ...extra })

/** The tree as indented text: folders end in "/", files are plain. */
function outline(nodes: TreeNode[], indent = ''): string[] {
  return nodes.flatMap((node) =>
    node.kind === 'file'
      ? [`${indent}${node.name}`]
      : [`${indent}${node.name}/`, ...outline(node.children, `${indent}  `)],
  )
}

const tree = (...paths: string[]): string[] =>
  outline(buildChangeTree(root, paths.map((path) => change(path))))

describe('buildChangeTree', () => {
  it('is empty without changes', () => {
    expect(buildChangeTree(root, [])).toEqual([])
  })

  it('lists files in the root without a folder, alphabetically', () => {
    expect(tree('b.txt', 'README.md', 'a.txt')).toEqual(['a.txt', 'b.txt', 'README.md'])
  })

  it('puts the files of the root above its folders', () => {
    expect(tree('docs/x.md', 'z.txt', 'src/a.ts', 'src/b.ts', 'a.txt')).toEqual([
      'a.txt',
      'z.txt',
      'docs/',
      '  x.md',
      'src/',
      '  a.ts',
      '  b.ts',
    ])
  })

  it('puts folders before files inside a folder, each alphabetically', () => {
    expect(tree('src/z.ts', 'src/b/x.ts', 'src/a/x.ts', 'src/c.ts', 'other.txt')).toEqual([
      'other.txt',
      'src/',
      '  a/',
      '    x.ts',
      '  b/',
      '    x.ts',
      '  c.ts',
      '  z.ts',
    ])
  })

  it('sorts numbers by value', () => {
    expect(tree('file-10.txt', 'file-9.txt')).toEqual(['file-9.txt', 'file-10.txt'])
  })

  it('joins a chain of folders that each have only one folder', () => {
    expect(
      tree('src/renderer/src/components/git/A.vue', 'src/renderer/src/components/git/B.vue'),
    ).toEqual(['src/renderer/src/components/git/', '  A.vue', '  B.vue'])
  })

  it('joins up to the folder that branches, and not into a single file', () => {
    expect(
      tree('src/renderer/a/x.ts', 'src/renderer/b/y.ts', 'src/main/only/z.ts', 'src/main/w/v.ts'),
    ).toEqual([
      'src/',
      '  main/',
      '    only/',
      '      z.ts',
      '    w/',
      '      v.ts',
      '  renderer/',
      '    a/',
      '      x.ts',
      '    b/',
      '      y.ts',
    ])
    // One file below one folder: the folder stays a row of its own.
    expect(tree('a/b.txt')).toEqual(['a/', '  b.txt'])
  })

  it('does not join a folder that has a file next to its folder', () => {
    expect(tree('src/a.ts', 'src/deep/er/b.ts')).toEqual(['src/', '  deep/er/', '    b.ts', '  a.ts'])
  })

  it('keys a folder by its path below the project, joined chains included', () => {
    const [folder] = buildChangeTree(root, [change('src/a/b/c.ts')])
    expect(folder).toMatchObject({ kind: 'folder', key: 'src/a/b', name: 'src/a/b' })
  })

  it('names a joined folder by its whole chain, and a nested one by its own part', () => {
    const [top] = buildChangeTree(root, [change('src/a/x.ts'), change('src/b/y.ts')])
    expect(top).toMatchObject({ kind: 'folder', key: 'src', name: 'src' })
    const inner = top?.kind === 'folder' ? top.children[0] : undefined
    expect(inner).toMatchObject({ kind: 'folder', key: 'src/a', name: 'a' })
  })

  it('gives each folder every change below it, also through a joined chain', () => {
    const nodes = buildChangeTree(root, [
      change('src/a/x.ts'),
      change('src/a/b/y.ts'),
      change('src/c.ts'),
      change('top.txt'),
    ])
    const src = nodes.find((node) => node.kind === 'folder')
    expect(src?.kind === 'folder' && src.changes.map((each) => each.path)).toEqual([
      `${root}/src/a/b/y.ts`,
      `${root}/src/a/x.ts`,
      `${root}/src/c.ts`,
    ])
  })

  it('places a renamed file under its new folder, and keeps the change', () => {
    const renamed = change('new/place/b.ts', 'renamed', { originalPath: `${root}/old/a.ts` })
    const nodes = buildChangeTree(root, [renamed])
    expect(outline(nodes)).toEqual(['new/place/', '  b.ts'])
    const folder = nodes[0]
    expect(folder?.kind === 'folder' && folder.children[0]).toMatchObject({
      kind: 'file',
      change: renamed,
    })
  })

  it('works with a root that ends in a slash', () => {
    const nodes = buildChangeTree('/p/app/', [change('src/a.ts')])
    expect(outline(nodes)).toEqual(['src/', '  a.ts'])
  })
})

/** Rows as "level name", with "+" or "-" for an open or closed folder. */
const show = (rows: ChangeRow[]): string[] =>
  rows.map((row) =>
    row.kind === 'file'
      ? `${row.level} ${row.change.path.slice(root.length + 1)}`
      : `${row.level} ${row.expanded ? '+' : '-'}${row.name}`,
  )

const sample = buildChangeTree(root, [
  change('README.md'),
  change('src/a/x.ts'),
  change('src/a/y.ts'),
  change('src/b/z.ts'),
  change('src/top.ts'),
  change('docs/g.md'),
])

describe('visibleRows', () => {
  it('shows everything while nothing is closed', () => {
    expect(show(visibleRows(sample, () => true))).toEqual([
      '1 README.md',
      '1 +docs',
      '2 docs/g.md',
      '1 +src',
      '2 +a',
      '3 src/a/x.ts',
      '3 src/a/y.ts',
      '2 +b',
      '3 src/b/z.ts',
      '2 src/top.ts',
    ])
  })

  it('hides what is below a closed folder, however deep', () => {
    const closed = new Set(['src'])
    const rows = visibleRows(sample, (key) => !closed.has(key))
    expect(show(rows)).toEqual(['1 README.md', '1 +docs', '2 docs/g.md', '1 -src'])
  })

  it('keeps the inner folders closed or open on their own', () => {
    const closed = new Set(['src/a'])
    const rows = visibleRows(sample, (key) => !closed.has(key))
    expect(show(rows)).toContain('2 -a')
    expect(show(rows)).not.toContain('3 src/a/x.ts')
    expect(show(rows)).toContain('3 src/b/z.ts')
  })

  it('keeps a closed folder closed when its chain splits below it (IDE-151)', () => {
    // One row for src/a/b: the user closes it.
    const [chain] = buildChangeTree(root, [change('src/a/b/c.ts')])
    const closed = new Set<string>()
    if (chain?.kind === 'folder') closed.add(chain.top)

    // A file next to it: the chain is now src, and a/b below it.
    const split = buildChangeTree(root, [change('src/a/b/c.ts'), change('src/d.ts')])
    const rows = visibleRows(split, (top) => !closed.has(top))

    expect(show(rows)).toEqual(['1 -src'])
  })

  it('numbers the rows among their siblings, for screen readers', () => {
    const rows = visibleRows(sample, () => true)
    const by = (id: string): ChangeRow | undefined => rows.find((row) => row.id === id)
    expect(by(`${root}/README.md`)).toMatchObject({ position: 1, setSize: 3 })
    expect(by('folder:docs')).toMatchObject({ position: 2, setSize: 3 })
    expect(by('folder:src')).toMatchObject({ position: 3, setSize: 3 })
    expect(by('folder:src/a')).toMatchObject({ position: 1, setSize: 3 })
    expect(by('folder:src/b')).toMatchObject({ position: 2, setSize: 3 })
    expect(by(`${root}/src/top.ts`)).toMatchObject({ position: 3, setSize: 3 })
    expect(by(`${root}/src/a/y.ts`)).toMatchObject({ position: 2, setSize: 2 })
  })

  it('says which row is the parent of each row', () => {
    const rows = visibleRows(sample, () => true)
    const parent = (id: string): string | null | undefined =>
      rows.find((row) => row.id === id)?.parent
    expect(parent(`${root}/README.md`)).toBeNull()
    expect(parent('folder:src')).toBeNull()
    expect(parent('folder:src/a')).toBe('folder:src')
    expect(parent(`${root}/src/a/x.ts`)).toBe('folder:src/a')
    expect(parent(`${root}/src/top.ts`)).toBe('folder:src')
  })

  it('gives every row an id of its own, files by path and folders by key', () => {
    const ids = visibleRows(sample, () => true).map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain(`${root}/README.md`)
    expect(ids).toContain('folder:src/a')
  })
})

describe('folderCheckState', () => {
  const a = change('a.ts')
  const b = change('b.ts')
  const c = change('c.ts')
  const conflict = change('conflict.ts', 'conflicted')
  const nested = change('other', 'modified', { repository: 'nested' })
  /** What the store says: everything that can be checked is, except what is listed. */
  const except =
    (...paths: GitChange[]) =>
    (each: GitChange): boolean =>
      isCheckable(each) && !paths.includes(each)

  it('is checked when every file is', () => {
    expect(folderCheckState([a, b], except())).toEqual({
      checked: true,
      indeterminate: false,
      disabled: false,
    })
  })

  it('is unchecked when none is', () => {
    expect(folderCheckState([a, b], except(a, b))).toEqual({
      checked: false,
      indeterminate: false,
      disabled: false,
    })
  })

  it('is indeterminate when only some are checked', () => {
    expect(folderCheckState([a, b, c], except(b))).toEqual({
      checked: false,
      indeterminate: true,
      disabled: false,
    })
  })

  it('leaves out what cannot be checked, as "select all" does', () => {
    // The conflict and the nested repository do not hold the folder back ...
    expect(folderCheckState([a, conflict, nested], except())).toEqual({
      checked: true,
      indeterminate: false,
      disabled: false,
    })
    // ... and do not count as checked either.
    expect(folderCheckState([a, conflict, nested], except(a))).toEqual({
      checked: false,
      indeterminate: false,
      disabled: false,
    })
  })

  it('is disabled when nothing below can be checked', () => {
    const files = [change('conflict.ts', 'conflicted')]
    expect(folderCheckState(files, () => false)).toEqual({
      checked: false,
      indeterminate: false,
      disabled: true,
    })
    expect(folderCheckState([], () => false).disabled).toBe(true)
  })
})

describe('folderCheckStates (IDE-187)', () => {
  const files = ['src/a.ts', 'src/b.ts', 'lib/c.ts', 'lib/d.ts', 'top.ts'].map((path) => change(path))
  const rows = visibleRows(buildChangeTree(root, files), () => true)

  it('asks about each file below a folder once, however often the row reads its state', () => {
    let asked = 0
    const states = folderCheckStates(rows, () => {
      asked++
      return true
    })

    // Four files in two folders: one question each. The row reads three values of its state.
    expect(asked).toBe(4)
    expect(states.get('folder:src')).toEqual({ checked: true, indeterminate: false, disabled: false })
    expect(states.get('folder:lib')?.checked).toBe(true)
    // A file row has none.
    expect(states.has(`${root}/top.ts`)).toBe(false)
  })

  it('is the state that `folderCheckState` gives for each folder', () => {
    const first = files[0]
    const isChecked = (each: GitChange): boolean => each !== first
    const states = folderCheckStates(rows, isChecked)

    for (const row of rows) {
      if (row.kind === 'folder') expect(states.get(row.id)).toEqual(folderCheckState(row.changes, isChecked))
    }
    expect(states.get('folder:src')?.indeterminate).toBe(true)
  })
})

describe('selectionToDiscard (IDE-193)', () => {
  const a = change('a.ts')
  const b = change('b.ts', 'added')
  const c = change('c.ts')
  const conflict = change('d.ts', 'conflicted')
  const submodule = change('lib', 'modified', { repository: 'submodule' })

  it('is every checked change that can be discarded, when the row is one of them', () => {
    expect(selectionToDiscard([a, b, conflict, submodule], b)).toEqual([a, b])
  })

  it('is nothing for a single checked change', () => {
    expect(selectionToDiscard([a, conflict], a)).toEqual([])
  })

  it('is nothing when the row is not among them', () => {
    expect(selectionToDiscard([a, b], c)).toEqual([])
    expect(selectionToDiscard([a, b, conflict], conflict)).toEqual([])
  })
})
