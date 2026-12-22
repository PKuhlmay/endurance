// Merging the branch of a session's copy back into the project (IDE-194). Git is the real one, in
// temporary repositories; the copy is made by the same code that makes it for a session.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCopy } from '../../src/main/claude/worktree'
import { gitCopyMergeChannels, type CopyMergeResult } from '../../src/shared/git-copy-merge'
import { resolve as german, type LocalizedText } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

vi.mock('electron', () => ({ dialog: {} }))

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project
let copy: string

const git = (folder: string, ...args: string[]): string => sandbox.git(folder, ...args)
const said = (text: LocalizedText): string => german('de', text)

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('weather', { 'a.txt': 'a: base\n', 'b.txt': 'b: base\n' })
  project = await app.open(root)
  const made = await createCopy(root, 'charts', sandbox.env)
  if (made.status !== 'created') throw new Error('no copy')
  copy = made.folder
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

/** A commit in the copy, as Claude would make one. */
function commitInCopy(path = 'new.txt', content = 'new\n'): void {
  sandbox.write(join(copy, path), content)
  git(copy, 'add', '--all')
  git(copy, 'commit', '--quiet', '--message', `add ${path}`)
}

const merge = (name = 'charts', on: Project = project): Promise<CopyMergeResult> =>
  app.invoke(gitCopyMergeChannels.merge, on.id, name) as Promise<CopyMergeResult>

/** The reason of a refusal, as the user reads it. */
async function refusal(name = 'charts'): Promise<string> {
  const result = await merge(name)
  return result.status === 'refused' ? said(result.message) : `not refused: ${result.status}`
}

describe('merging the branch of a copy back', () => {
  it('merges claude/<name> into the branch that the copy was made from', async () => {
    commitInCopy()

    await expect(merge()).resolves.toEqual({
      status: 'merged',
      branch: 'claude/charts',
      target: 'main',
    })

    expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('new\n')
    expect(git(root, 'merge-base', '--is-ancestor', 'claude/charts', 'main')).toBe('')
    expect(git(root, 'status', '--porcelain')).toBe('')
  })

  it('merges a branch that has gone its own way beside the target, with a merge commit', async () => {
    commitInCopy()
    sandbox.write(join(root, 'b.txt'), 'b: main\n')
    git(root, 'commit', '--quiet', '--all', '--message', 'main moves on')

    await expect(merge()).resolves.toMatchObject({ status: 'merged' })

    expect(git(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3)
    expect(existsSync(join(root, 'new.txt'))).toBe(true)
  })

  it('leaves a conflict in the project, for the change list, and says so', async () => {
    sandbox.write(join(copy, 'a.txt'), 'a: copy\n')
    git(copy, 'commit', '--quiet', '--all', '--message', 'copy')
    sandbox.write(join(root, 'a.txt'), 'a: main\n')
    git(root, 'commit', '--quiet', '--all', '--message', 'main')

    await expect(merge()).resolves.toEqual({
      status: 'conflict',
      branch: 'claude/charts',
      target: 'main',
    })

    expect(git(root, 'status', '--porcelain')).toBe('UU a.txt')
    expect(existsSync(join(git(root, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'))).toBe(true)
  })

  it('refuses while another branch than the one the copy came from is checked out', async () => {
    commitInCopy()
    git(root, 'switch', '--quiet', '--create', 'feature')
    const before = git(root, 'rev-parse', 'HEAD')

    expect(await refusal()).toContain('main')

    expect(git(root, 'rev-parse', 'HEAD')).toBe(before)
    expect(existsSync(join(root, 'new.txt'))).toBe(false)
  })

  it('refuses while a merge, rebase or the like is going on, and changes nothing', async () => {
    commitInCopy()
    git(root, 'switch', '--quiet', '--create', 'topic')
    sandbox.write(join(root, 'a.txt'), 'a: topic\n')
    git(root, 'commit', '--quiet', '--all', '--message', 'topic')
    git(root, 'switch', '--quiet', 'main')
    sandbox.write(join(root, 'a.txt'), 'a: main\n')
    git(root, 'commit', '--quiet', '--all', '--message', 'main')
    expect(() => git(root, 'merge', 'topic')).toThrow()

    expect(await refusal()).toContain('Merge')

    expect(git(root, 'status', '--porcelain')).toBe('UU a.txt')
    expect(existsSync(join(root, 'new.txt'))).toBe(false)
  })

  it('refuses a branch whose commits are in the target already', async () => {
    commitInCopy()
    git(root, 'merge', '--quiet', '--ff-only', 'claude/charts')

    expect(await refusal()).toContain('schon')
  })

  it('refuses, and touches nothing, where uncommitted changes of the project are in the way', async () => {
    sandbox.write(join(copy, 'a.txt'), 'a: copy\n')
    git(copy, 'commit', '--quiet', '--all', '--message', 'copy')
    sandbox.write(join(root, 'a.txt'), 'a: not committed\n')

    const result = await merge()

    expect(result.status).toBe('refused')
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('a: not committed\n')
    expect(existsSync(join(git(root, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'))).toBe(false)
  })

  it('refuses a copy that was made before the branch it came from was written down', async () => {
    commitInCopy()
    const note = join(git(copy, 'rev-parse', '--absolute-git-dir'), 'endurance-copy.json')
    const noted = JSON.parse(readFileSync(note, 'utf8')) as Record<string, string>
    expect(noted.base).toBe('main')
    delete noted.base
    writeFileSync(note, JSON.stringify(noted))

    expect(await refusal()).toContain('Zweig')

    expect(existsSync(join(root, 'new.txt'))).toBe(false)
  })

  it('merges only a copy that Endurance made from this project', async () => {
    commitInCopy()

    expect(await refusal('other')).toContain('other')
    expect(await refusal('')).not.toContain('not refused')
    expect(await refusal('../charts')).not.toContain('not refused')
    // The project that the copy is open as is not the one that it came from.
    const inCopy = await app.open(copy)
    const result = await merge('charts', inCopy)
    expect(result.status).toBe('refused')
    expect(existsSync(join(root, 'new.txt'))).toBe(false)
  })

  it('takes only strings', async () => {
    // A copy without a commit of its own: nothing to merge, but the call is understood.
    await expect(merge()).resolves.toMatchObject({ status: 'refused' })
    await expect(app.invoke(gitCopyMergeChannels.merge, project.id)).rejects.toThrow()
    await expect(app.invoke(gitCopyMergeChannels.merge, project.id, 7)).rejects.toThrow()
  })
})
