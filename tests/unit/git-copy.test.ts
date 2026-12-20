import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitCopyChannels } from '../../src/shared/git-copy'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

vi.mock('electron', () => ({ dialog: {} }))

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('r', { 'a.txt': 'a\n' })
  project = await app.open(root)
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

const copy = (commit: string): Promise<unknown> =>
  app.invoke(gitCopyChannels.copyCommitId, project.id, commit)

describe('copying the id of a commit', () => {
  it('puts the full id of a commit of the repository on the clipboard', async () => {
    const head = sandbox.git(root, 'rev-parse', 'HEAD')

    await expect(copy(head)).resolves.toBe(true)

    expect(app.clipboard).toEqual([head])
  })

  it.each([
    ['an id that is no commit', 'a'.repeat(40)],
    ['a short id', 'abc1234'],
    ['a name', 'HEAD'],
    ['text that is no id', 'rm -rf ~'],
    ['an empty string', ''],
  ])('puts nothing on the clipboard for %s', async (_what, text) => {
    await expect(copy(text)).resolves.toBe(false)

    expect(app.clipboard).toEqual([])
  })

  it('takes a project id and a commit', async () => {
    await expect(app.invoke(gitCopyChannels.copyCommitId, project.id)).rejects.toThrow('Invalid')
  })
})
