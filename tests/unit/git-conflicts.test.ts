import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasConflictMarkers } from '../../src/main/git/conflicts'
import { gitConflictChannels, type AbortResult, type ResolveResult } from '../../src/shared/git-conflicts'
import type { GitActivity } from '../../src/shared/git-commit'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

vi.mock('electron', () => ({ dialog: {} }))

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project

const base = { 'a.txt': 'a: base\n', 'b.txt': 'b: base\n' }
const at = (path: string): string => join(root, path)
const git = (...args: string[]): string => sandbox.git(root, ...args)

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('r', base)
  project = await app.open(root)
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

const activity = (): Promise<GitActivity | null> =>
  app.invoke(gitConflictChannels.activity, project.id) as Promise<GitActivity | null>
const resolve = (path: string): Promise<ResolveResult> =>
  app.invoke(gitConflictChannels.resolve, project.id, join(root, path)) as Promise<ResolveResult>
const abort = (which: GitActivity): Promise<AbortResult> =>
  app.invoke(gitConflictChannels.abort, project.id, which) as Promise<AbortResult>

/** `topic` and `main` both change a.txt: merging `topic` into `main` stops with a conflict. */
function conflictByMerge(): void {
  git('switch', '--quiet', '--create', 'topic')
  sandbox.write(at('a.txt'), 'a: topic\n')
  git('commit', '--quiet', '--all', '--message', 'topic')
  git('switch', '--quiet', 'main')
  sandbox.write(at('a.txt'), 'a: main\n')
  git('commit', '--quiet', '--all', '--message', 'main')
  try {
    git('merge', 'topic')
  } catch {
    // The conflict is what is wanted.
  }
}

/** Like `conflictByMerge`, but as a rebase of `topic` onto `main`. */
function conflictByRebase(): void {
  conflictByMerge()
  git('merge', '--abort')
  git('switch', '--quiet', 'topic')
  try {
    git('rebase', 'main')
  } catch {
    // The conflict is what is wanted.
  }
}

const porcelain = (): string => git('status', '--porcelain')

describe('what is going on', () => {
  it('is nothing in a quiet repository, and a merge in the middle of one', async () => {
    expect(await activity()).toBeNull()
    conflictByMerge()
    expect(await activity()).toBe('merge')
  })

  it('is a rebase while one stands', async () => {
    conflictByRebase()
    expect(await activity()).toBe('rebase')
  })

  it('is nothing for a folder without a repository', async () => {
    const plain = await app.open(sandbox.folder('plain'))
    expect(await app.invoke(gitConflictChannels.activity, plain.id)).toBeNull()
  })
})

describe('conflict markers', () => {
  it('are found when git wrote them, and not when a line only quotes one', () => {
    expect(hasConflictMarkers('x\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\ny\n')).toBe(true)
    expect(hasConflictMarkers('<<<<<<< HEAD\r\nours\r\n=======\r\ntheirs\r\n>>>>>>> topic\r\n')).toBe(true)
    expect(hasConflictMarkers('Write <<<<<<< to start a conflict.\n')).toBe(false)
    expect(hasConflictMarkers('<<<<<<< HEAD\nours\n')).toBe(false)
    expect(hasConflictMarkers('Title\n=======\nA setext heading\n')).toBe(false)
  })
})

describe('marking a file as resolved', () => {
  it('stages a file whose conflict was solved, without asking', async () => {
    conflictByMerge()
    expect(porcelain()).toBe('UU a.txt')
    sandbox.write(at('a.txt'), 'a: both\n')

    await expect(resolve('a.txt')).resolves.toEqual({ ok: true })

    expect(porcelain()).toBe('M  a.txt')
    expect(app.questions).toEqual([])
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: both\n')
  })

  it('asks first if conflict markers are still in the file, and stages nothing on "no"', async () => {
    conflictByMerge()
    app.answers.ask = false

    await expect(resolve('a.txt')).resolves.toEqual({ ok: false, reason: 'cancelled' })

    expect(app.questions).toEqual([{ kind: 'resolve-markers', path: 'a.txt' }])
    expect(porcelain()).toBe('UU a.txt')
  })

  it('stages the file with its markers when the user says yes to the question', async () => {
    conflictByMerge()

    await expect(resolve('a.txt')).resolves.toEqual({ ok: true })

    expect(app.questions).toHaveLength(1)
    expect(porcelain()).toBe('M  a.txt')
    expect(readFileSync(at('a.txt'), 'utf8')).toContain('<<<<<<<')
  })

  it('touches only the file it was asked for', async () => {
    conflictByMerge()
    sandbox.write(at('b.txt'), 'b: edited\n')
    sandbox.write(at('a.txt'), 'a: both\n')

    await resolve('a.txt')

    expect(porcelain().split('\n').sort()).toEqual([' M b.txt', 'M  a.txt'])
  })

  it('refuses a file that is no conflict, and a path that is no change', async () => {
    conflictByMerge()
    sandbox.write(at('b.txt'), 'b: edited\n')

    await expect(resolve('b.txt')).resolves.toEqual({ ok: false, reason: 'not-conflicted' })
    await expect(resolve('nothing.txt')).resolves.toEqual({ ok: false, reason: 'gone' })

    expect(porcelain().split('\n').sort()).toEqual([' M b.txt', 'UU a.txt'])
    expect(app.questions).toEqual([])
  })

  it('resolves a file that one side deleted', async () => {
    git('switch', '--quiet', '--create', 'topic')
    git('rm', '--quiet', 'a.txt')
    git('commit', '--quiet', '--message', 'topic deletes')
    git('switch', '--quiet', 'main')
    sandbox.write(at('a.txt'), 'a: main\n')
    git('commit', '--quiet', '--all', '--message', 'main edits')
    try {
      git('merge', 'topic')
    } catch {
      // The conflict is what is wanted.
    }
    expect(porcelain()).toBe('UD a.txt')

    await expect(resolve('a.txt')).resolves.toEqual({ ok: true })

    // The file stays as it is on this branch: nothing differs from HEAD, and nothing conflicts.
    expect(porcelain()).toBe('')
    expect(git('ls-files', '--unmerged')).toBe('')
  })
})

describe('ending a merge or rebase', () => {
  it('asks first, and does nothing if the user says no', async () => {
    conflictByMerge()
    app.answers.ask = false

    await expect(abort('merge')).resolves.toEqual({ ok: false, reason: 'cancelled' })

    expect(app.questions).toEqual([{ kind: 'abort', activity: 'merge' }])
    expect(existsSync(at('.git/MERGE_HEAD'))).toBe(true)
    expect(porcelain()).toBe('UU a.txt')
  })

  it('takes a merge back to where the branch was', async () => {
    conflictByMerge()
    const head = git('rev-parse', 'HEAD')
    sandbox.write(at('a.txt'), 'a: half solved\n')

    await expect(abort('merge')).resolves.toEqual({ ok: true })

    expect(existsSync(at('.git/MERGE_HEAD'))).toBe(false)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: main\n')
    expect(porcelain()).toBe('')
  })

  it('takes a rebase back to where the branch was', async () => {
    conflictByRebase()
    const topic = git('rev-parse', 'topic')

    await expect(abort('rebase')).resolves.toEqual({ ok: true })

    expect(existsSync(at('.git/rebase-merge'))).toBe(false)
    expect(git('symbolic-ref', '--short', 'HEAD')).toBe('topic')
    expect(git('rev-parse', 'HEAD')).toBe(topic)
    expect(porcelain()).toBe('')
  })

  it('ends a cherry-pick and a revert with their own command', async () => {
    git('switch', '--quiet', '--create', 'topic')
    sandbox.write(at('a.txt'), 'a: topic\n')
    git('commit', '--quiet', '--all', '--message', 'topic')
    const pick = git('rev-parse', 'HEAD')
    git('switch', '--quiet', 'main')
    sandbox.write(at('a.txt'), 'a: main\n')
    git('commit', '--quiet', '--all', '--message', 'main')
    try {
      git('cherry-pick', pick)
    } catch {
      // The conflict is what is wanted.
    }
    expect(await activity()).toBe('cherry-pick')

    await expect(abort('cherry-pick')).resolves.toEqual({ ok: true })

    expect(await activity()).toBeNull()
    expect(porcelain()).toBe('')
  })

  it('does not end what the user did not see', async () => {
    conflictByMerge()

    await expect(abort('rebase')).resolves.toEqual({ ok: false, reason: 'changed', activity: 'merge' })

    expect(app.questions).toEqual([])
    expect(existsSync(at('.git/MERGE_HEAD'))).toBe(true)
  })

  it('has nothing to end in a quiet repository', async () => {
    await expect(abort('merge')).resolves.toEqual({ ok: false, reason: 'nothing' })
    expect(app.questions).toEqual([])
  })

  it('does not end a merge that was ended by hand while the question was open', async () => {
    conflictByMerge()
    // The user answers "yes" only after the terminal has ended the merge.
    Object.defineProperty(app.answers, 'ask', {
      get: () => {
        execFileSync('git', ['-C', root, 'merge', '--abort'], { env: sandbox.env })
        return true
      },
      configurable: true,
    })

    await expect(abort('merge')).resolves.toEqual({ ok: false, reason: 'nothing' })
    expect(porcelain()).toBe('')
  })
})
