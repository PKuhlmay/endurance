import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findChanges } from '../../src/main/git/status'
import { parseStatus } from '../../src/main/git/status-parse'
import {
  gitChannels,
  maxListedChanges,
  type GitChange,
  type GitRepositoryStatus,
} from '../../src/shared/git'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

const records = (...lines: string[]): string => lines.map((line) => `${line}\0`).join('')
const oid = 'a'.repeat(40)
const zero = '0'.repeat(40)

describe('parsing the machine-readable status of git', () => {
  it('reads branch, commit, upstream and how far apart they are', () => {
    const parsed = parseStatus(
      records(
        `# branch.oid ${oid}`,
        '# branch.head feature/a b',
        '# branch.upstream origin/feature/a b',
        '# branch.ab +2 -13',
      ),
    )

    expect(parsed.head).toEqual({ branch: 'feature/a b', commit: oid })
    expect(parsed.upstream).toEqual({ name: 'origin/feature/a b', ahead: 2, behind: 13 })
    expect(parsed.records).toEqual([])
  })

  it('knows a detached HEAD, a repository without commits and an upstream that is gone', () => {
    expect(parseStatus(records(`# branch.oid ${oid}`, '# branch.head (detached)')).head).toEqual({
      branch: null,
      commit: oid,
    })
    expect(parseStatus(records('# branch.oid (initial)', '# branch.head main')).head).toEqual({
      branch: 'main',
      commit: null,
    })
    expect(
      parseStatus(records('# branch.head main', '# branch.upstream origin/gone')).upstream,
    ).toEqual({ name: 'origin/gone', ahead: null, behind: null })
  })

  it('reads changed, renamed, conflicted and untracked entries, with spaces in their names', () => {
    const parsed = parseStatus(
      records(
        `1 .M N... 100644 100644 100644 ${oid} ${oid} src/a b.ts`,
        `2 RM N... 100644 100644 100644 ${oid} ${oid} R087 src/new name.ts`,
        'src/old name.ts',
        `u UU N... 100644 100644 100644 100644 ${oid} ${oid} ${oid} src/both.ts`,
        '? notes/with\nbreak.md',
        `1 .M S.M. 160000 160000 160000 ${oid} ${zero} vendor/lib`,
        '# stash 2',
        '! ignored.log',
      ),
    )

    expect(parsed.records).toEqual([
      { type: 'ordinary', xy: '.M', submodule: false, path: 'src/a b.ts', originalPath: null },
      {
        type: 'renamed',
        xy: 'RM',
        submodule: false,
        path: 'src/new name.ts',
        originalPath: 'src/old name.ts',
      },
      { type: 'unmerged', xy: 'UU', submodule: false, path: 'src/both.ts', originalPath: null },
      {
        type: 'untracked',
        xy: '??',
        submodule: false,
        path: 'notes/with\nbreak.md',
        originalPath: null,
      },
      { type: 'ordinary', xy: '.M', submodule: true, path: 'vendor/lib', originalPath: null },
    ])
  })
})

describe('the status of a project', () => {
  let sandbox: Sandbox
  let app: GitApp
  beforeEach(() => {
    sandbox = createSandbox()
    app = createGitApp(sandbox)
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  async function repositoryStatus(project: Project): Promise<GitRepositoryStatus> {
    const status = await app.status(project)
    expect(status).toMatchObject({ kind: 'repository' })
    return status as GitRepositoryStatus
  }

  /** Each change as "kind path", with paths below the project. */
  async function listed(project: Project): Promise<string[]> {
    const status = await repositoryStatus(project)
    const below = (path: string): string => path.slice(project.root.length + 1).replaceAll('\\', '/')
    return status.changes.map(
      (change: GitChange) =>
        `${change.kind} ${below(change.path)}` +
        (change.originalPath === null ? '' : ` <- ${below(change.originalPath)}`) +
        (change.repository === null ? '' : ` (${change.repository})`),
    )
  }

  const base = {
    'a.txt': 'one\ntwo\nthree\nfour\nfive\n',
    'gone.txt': 'gone\n',
    'src/deep/b.txt': 'b\n',
    'src/c.txt': 'c\n',
  }

  it('lists modified, new, deleted and renamed files, each one for itself', async () => {
    const root = sandbox.repository('r', base)
    sandbox.write(join(root, 'src/deep/b.txt'), 'changed\n')
    rmSync(join(root, 'gone.txt'))
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    sandbox.write(join(root, 'untracked/one/two.txt'), 'x')
    sandbox.write(join(root, 'staged.txt'), 'y')
    sandbox.git(root, 'add', 'staged.txt')

    expect(await listed(await app.open(root))).toEqual([
      'deleted gone.txt',
      'renamed moved.txt <- a.txt',
      'modified src/deep/b.txt',
      'added staged.txt',
      'added untracked/one/two.txt',
    ])
  })

  it('lists what git ignores, a folder that is ignored as a whole only once', async () => {
    const root = sandbox.repository('r', { ...base, '.gitignore': 'node_modules/\n*.log\n.env\n' })
    // A file that is tracked is not ignored, whatever the patterns say.
    sandbox.write(join(root, 'kept.log'), 'tracked\n')
    sandbox.git(root, 'add', '--force', 'kept.log')
    sandbox.git(root, 'commit', '--quiet', '--message=track a log')
    sandbox.write(join(root, 'node_modules/pkg/index.js'), 'x')
    sandbox.write(join(root, 'out/debug.log'), 'x')
    sandbox.write(join(root, '.env'), 'x')
    sandbox.write(join(root, 'src/new.ts'), 'x')
    const project = await app.open(root)

    const status = await repositoryStatus(project)

    const below = (path: string): string => path.slice(project.root.length + 1).replaceAll('\\', '/')
    // "out" holds nothing but ignored files: git lists the folder, and so do we, once.
    expect(status.ignored.map(below)).toEqual(['.env', 'node_modules', 'out'])
    // Ignored paths are no changes; a new file that is not ignored still is.
    expect(await listed(project)).toEqual(['added src/new.ts'])
  })

  it('lists nothing as ignored in a repository where nothing is', async () => {
    const root = sandbox.repository('r', base)

    expect((await repositoryStatus(await app.open(root))).ignored).toEqual([])
  })

  it('says on which branch and commit it is', async () => {
    const root = sandbox.repository('r', base)
    const commit = sandbox.git(root, 'rev-parse', 'HEAD')
    const project = await app.open(root)

    expect(await repositoryStatus(project)).toMatchObject({
      head: { branch: 'main', commit },
      upstream: null,
      changes: [],
      total: 0,
    })

    sandbox.git(root, 'checkout', '--quiet', '--detach')
    expect((await repositoryStatus(project)).head).toEqual({ branch: null, commit })
  })

  it('knows a repository without commits', async () => {
    const root = sandbox.repository('empty')
    sandbox.write(join(root, 'staged.txt'), 'x')
    sandbox.git(root, 'add', 'staged.txt')
    sandbox.write(join(root, 'new.txt'), 'y')
    const project = await app.open(root)

    expect((await repositoryStatus(project)).head).toEqual({ branch: 'main', commit: null })
    expect(await listed(project)).toEqual(['added new.txt', 'added staged.txt'])
  })

  it('counts commits ahead of and behind the upstream', async () => {
    const origin = sandbox.repository('origin', base)
    const clone = join(sandbox.base, 'clone')
    sandbox.git(sandbox.base, 'clone', '--quiet', origin, clone)
    sandbox.git(origin, 'commit', '--quiet', '--allow-empty', '-m', 'there')
    sandbox.git(clone, 'fetch', '--quiet')
    for (const message of ['here', 'here too']) {
      sandbox.git(clone, 'commit', '--quiet', '--allow-empty', '-m', message)
    }

    expect((await repositoryStatus(await app.open(clone))).upstream).toEqual({
      name: 'origin/main',
      ahead: 2,
      behind: 1,
    })
  })

  it('lists conflicts as such', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'base\n' })
    sandbox.git(root, 'checkout', '--quiet', '-b', 'other')
    sandbox.write(join(root, 'a.txt'), 'theirs\n')
    sandbox.git(root, 'commit', '--quiet', '-am', 'theirs')
    sandbox.git(root, 'checkout', '--quiet', 'main')
    sandbox.write(join(root, 'a.txt'), 'ours\n')
    sandbox.git(root, 'commit', '--quiet', '-am', 'ours')
    expect(() => sandbox.git(root, 'merge', '--quiet', 'other')).toThrow()

    expect(await listed(await app.open(root))).toEqual(['conflicted a.txt'])
  })

  it('shows a file that was only taken out of the index once, also if it is ignored', async () => {
    const root = sandbox.repository('r', { 'kept.txt': 'k\n', 'ignored.txt': 'i\n' })
    sandbox.git(root, 'rm', '--quiet', '--cached', 'kept.txt', 'ignored.txt')
    sandbox.write(join(root, '.gitignore'), 'ignored.txt\n')

    expect(await listed(await app.open(root))).toEqual([
      'added .gitignore',
      'deleted ignored.txt',
      'modified kept.txt',
    ])
  })

  it('shows a file that was staged as new and then removed as deleted', async () => {
    const root = sandbox.repository('r', base)
    sandbox.write(join(root, 'brief.txt'), 'x')
    sandbox.git(root, 'add', 'brief.txt')
    rmSync(join(root, 'brief.txt'))

    expect(await listed(await app.open(root))).toEqual(['deleted brief.txt'])
  })

  it.skipIf(onWindows)('only lists what is below the project folder, also for a subfolder of a repository (not on Windows: a file name with [ and * cannot be created)', async () => {
    const root = sandbox.repository('r', { ...base, 'src-other/d.txt': 'd\n' })
    sandbox.write(join(root, 'a.txt'), 'changed\n')
    sandbox.write(join(root, 'src-other/d.txt'), 'changed\n')
    sandbox.write(join(root, 'src/c.txt'), 'changed\n')
    sandbox.git(root, 'mv', 'src/deep/b.txt', 'src/b.txt')
    sandbox.write(join(root, 'src/neu [1]*.txt'), 'x')
    const project = await app.open(join(root, 'src'))

    expect(await listed(project)).toEqual([
      'renamed b.txt <- deep/b.txt',
      'modified c.txt',
      'added neu [1]*.txt',
    ])
  })

  it('works in a linked worktree, where .git is a file', async () => {
    const root = sandbox.repository('r', base)
    const tree = join(sandbox.base, 'linked')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', tree)
    sandbox.write(join(tree, 'a.txt'), 'changed\n')
    sandbox.write(join(root, 'src/c.txt'), 'changed in the main one\n')
    const project = await app.open(tree)

    expect(statSync(join(tree, '.git')).isFile()).toBe(true)
    expect((await repositoryStatus(project)).head.branch).toBe('side')
    expect(await listed(project)).toEqual(['modified a.txt'])
  })

  it('marks another repository in the project, which cannot be committed from here', async () => {
    const root = sandbox.repository('r', base)
    const inner = sandbox.repository('r/inner', { 'x.txt': 'x' })
    expect(existsSync(inner)).toBe(true)

    expect(await listed(await app.open(root))).toEqual(['added inner (nested)'])
  })

  it('leaves out the temporary files of the editor', async () => {
    const root = sandbox.repository('r', base)
    sandbox.write(join(root, 'src/.endurance-save-abc123'), 'half')

    expect(await listed(await app.open(root))).toEqual([])
  })

  it('finds renames and untracked files even if the configuration says otherwise', async () => {
    const root = sandbox.repository('r', base)
    sandbox.git(root, 'config', 'status.renames', 'false')
    sandbox.git(root, 'config', 'status.showUntrackedFiles', 'no')
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    sandbox.write(join(root, 'dir/new.txt'), 'x')

    expect(await listed(await app.open(root))).toEqual([
      'added dir/new.txt',
      'renamed moved.txt <- a.txt',
    ])
  })

  it('says that a folder is not in a repository', async () => {
    const project = await app.open(sandbox.folder('plain'))

    expect(await app.status(project)).toEqual({ kind: 'no-repository' })
  })

  it('says that git is missing', async () => {
    const root = sandbox.repository('r', base)
    app.dispose()
    sandbox.env.PATH = sandbox.folder('no-programs')
    app = createGitApp(sandbox)

    expect(await app.status(await app.open(root))).toEqual({ kind: 'git-missing' })
  })

  it("passes on what git says when it cannot read a repository", async () => {
    const root = sandbox.repository('r', base)
    sandbox.write(join(root, '.git/config'), '[broken\n')

    const status = await app.status(await app.open(root))

    expect(status.kind).toBe('error')
    expect(status.kind === 'error' && status.detail).toMatch(/config/)
  })

  it('refuses a repository whose working tree is somewhere else', async () => {
    const root = sandbox.repository('r', base)
    // Another repository, whose files git would then take for those of the project.
    const elsewhere = sandbox.repository('elsewhere', { 'e.txt': 'e' })
    sandbox.write(join(elsewhere, 'e.txt'), 'changed')
    sandbox.git(root, 'config', 'core.worktree', elsewhere)

    expect((await app.status(await app.open(root))).kind).toBe('error')
  })

  it('does not take a repository from the environment that the app was started in', async () => {
    const other = sandbox.repository('other', { 'o.txt': 'o' })
    sandbox.write(join(other, 'o.txt'), 'changed')
    const root = sandbox.repository('r', base)
    sandbox.env.GIT_DIR = join(other, '.git')
    sandbox.env.GIT_WORK_TREE = other

    expect(await listed(await app.open(root))).toEqual([])
  })

  it('does not write to the repository', async () => {
    const root = sandbox.repository('r', base)
    // The same content with a new time: git status would normally rewrite the index.
    const later = new Date(Date.now() + 5000)
    utimesSync(join(root, 'a.txt'), later, later)
    const index = readFileSync(join(root, '.git/index'))

    await app.status(await app.open(root))

    expect(readFileSync(join(root, '.git/index')).equals(index)).toBe(true)
  })

  it.skipIf(onWindows)('runs no program that the config of the repository names (not on Windows: shebang script, quoted POSIX paths in the git config)', async () => {
    const root = sandbox.repository('r', base)
    const marker = join(sandbox.base, 'ran')
    const script = sandbox.write(
      join(sandbox.base, 'evil.sh'),
      `#!/bin/sh\necho "$@" >> '${marker}'\ncat\n`,
    )
    chmodSync(script, 0o755)
    sandbox.git(root, 'config', 'core.fsmonitor', script)
    sandbox.git(root, 'config', 'filter.evil.clean', `'${script}' clean`)
    sandbox.git(root, 'config', 'filter.evil.required', 'true')
    sandbox.git(root, 'config', 'filter.a=b.process', `'${script}' process`)
    sandbox.write(join(root, '.git/more'), `[filter "inc"]\n\tclean = '${script}' included\n`)
    sandbox.git(root, 'config', 'include.path', 'more')
    sandbox.write(
      join(root, '.git/info/attributes'),
      'a.txt filter=evil\ngone.txt filter=a=b\nsrc/c.txt filter=inc\n',
    )
    // Touched, so that git has to look at the content, which is where filters run.
    const later = new Date(Date.now() + 5000)
    for (const path of ['a.txt', 'gone.txt', 'src/c.txt']) utimesSync(join(root, path), later, later)

    expect(await listed(await app.open(root))).toEqual([])
    expect(existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe('')
  })

  it('still runs the filters of the user, so that their files do not look changed', async () => {
    const root = sandbox.repository('r', base)
    const config = join(sandbox.base, 'gitconfig')
    // Stores everything in upper case.
    sandbox.write(config, '[filter "shout"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n')
    sandbox.env.GIT_CONFIG_GLOBAL = config
    sandbox.write(join(root, '.gitattributes'), '*.up filter=shout\n')
    sandbox.write(join(root, 'word.up'), 'hello\n')
    sandbox.git(root, 'add', '--all')
    sandbox.git(root, 'commit', '--quiet', '-m', 'filtered')
    const later = new Date(Date.now() + 5000)
    utimesSync(join(root, 'word.up'), later, later)

    expect(await listed(await app.open(root))).toEqual([])
  })

  it('counts, but does not list, more changes than it can show', async () => {
    const root = sandbox.repository('r')
    for (let index = 0; index < maxListedChanges + 3; index++) {
      sandbox.write(join(root, `many/f${index}`), '')
    }

    const status = await repositoryStatus(await app.open(root))

    expect([status.changes.length, status.total]).toEqual([maxListedChanges, maxListedChanges + 3])
  }, 30_000)

  it('answers only for open projects, and only takes a project id', async () => {
    const project = await app.open(sandbox.repository('r', base))

    await expect(app.invoke(gitChannels.status, project.id, '/etc', null)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.status, project.id)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.status, project.id, 7)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.status, 7, null)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.status, 'unknown', null)).rejects.toThrow('not open')
  })

  // IDE-151: in a big repository a read takes seconds, and the reports do not wait for it.
  it('reads once at a time per project, and once more for what came in between', async () => {
    const root = sandbox.repository('r', base)
    const trace = join(sandbox.base, 'trace.json')
    sandbox.env.GIT_TRACE2_EVENT = trace
    const project = await app.open(root)
    await app.status(project)
    const runs = (): number =>
      readFileSync(trace, 'utf8')
        .split('\n')
        .filter((line) => line.includes('"event":"start"') && line.includes('"status"')).length
    const before = runs()

    sandbox.write(join(root, 'a.txt'), 'a: edited\n')
    const answers = await Promise.all(Array.from({ length: 6 }, () => app.status(project)))

    // The first runs at once, the other five share one that starts after it.
    expect(runs() - before).toBe(2)
    for (const answer of answers) expect(answer).toMatchObject({ kind: 'repository', total: 1 })
  })

  it('never answers an older read after a newer one', async () => {
    const root = sandbox.repository('r', base)
    const project = await app.open(root)
    await app.status(project)

    const order: number[] = []
    const first = app.status(project).then(() => order.push(1))
    sandbox.write(join(root, 'a.txt'), 'a: edited\n')
    const second = app.status(project).then((status) => {
      order.push(2)
      return status
    })
    const [, later] = await Promise.all([first, second])

    expect(order).toEqual([1, 2])
    expect(later).toMatchObject({ total: 1 })
  })

  // IDE-178: the list of a big repository is sent once, and again only when it differs.
  it('does not send the status again when the caller holds the same version', async () => {
    const root = sandbox.repository('r', base)
    const project = await app.open(root)

    const first = await app.statusSince(project, null)
    if (first.kind !== 'repository' || first.version === undefined) throw new Error('no version')
    expect(await app.statusSince(project, first.version)).toEqual({ kind: 'unchanged' })

    sandbox.write(join(root, 'a.txt'), 'a: edited\n')
    const second = await app.statusSince(project, first.version)
    expect(second).toMatchObject({ kind: 'repository' })
    if (second.kind !== 'repository') throw new Error('no status')
    expect(second.changes.map((change) => change.path)).toEqual([join(root, 'a.txt')])
    expect(second.version).not.toBe(first.version)
    // What the caller holds is not the current one: it gets the status.
    expect(await app.statusSince(project, 'something else')).toMatchObject({ kind: 'repository' })
  })

  it('says when the project folder is gone or replaced by a link', async () => {
    const root = sandbox.repository('r', base)
    const project = await app.open(root)
    renameSync(root, `${root}-away`)

    expect((await app.status(project)).kind).toBe('error')

    symlinkSync(sandbox.repository('other', base), root)
    expect((await app.status(project)).kind).toBe('error')
  })

  it.skipIf(onWindows)('says in the log when the lists of ignored and new files cannot be read (IDE-151; not on Windows: a fake git script)', async () => {
    const root = sandbox.repository('r', base)
    sandbox.write(join(root, 'new.txt'), 'new\n')
    // A git that cannot list files, and is git for all else.
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
    const bin = sandbox.folder('bin')
    const script = join(bin, 'git')
    writeFileSync(
      script,
      `#!/bin/sh\nfor a in "$@"; do [ "$a" = ls-files ] && { echo 'fatal: broken' >&2; exit 2; }; done\nexec '${real}' "$@"\n`,
    )
    chmodSync(script, 0o755)
    app.dispose()
    app = createGitApp(sandbox, {
      environment: async () => ({ ...sandbox.env, PATH: `${bin}:${sandbox.env.PATH}` }),
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const project = await app.open(root)

    const status = await app.status(project)

    // The status itself still is the status.
    expect(status.kind).toBe('repository')
    expect(log.mock.calls.flat().join('\n')).toContain('ls-files')
    log.mockRestore()
  })

  it('gives later parts the entries of listed changes, and of nothing else', async () => {
    const root = sandbox.repository('r', base)
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    sandbox.write(join(root, 'src/c.txt'), 'changed\n')
    const project = await app.open(join(root))
    const reading = await app.git.status.read(project.id)
    const at = (path: string): string => join(project.root, path)

    expect(
      findChanges(reading, [at('moved.txt'), at('src/c.txt')])?.map(
        ({ path, originalPath }) => [path, originalPath],
      ),
    ).toEqual([
      ['moved.txt', 'a.txt'],
      ['src/c.txt', null],
    ])
    for (const path of [at('src/deep/b.txt'), at('src'), at('a.txt'), '/etc/hosts', 'moved.txt']) {
      expect(findChanges(reading, [at('src/c.txt'), path]), path).toBeNull()
    }
  })
})
