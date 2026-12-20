import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { requireCleanTree } from '../../scripts/clean-tree.mts'
import { createSandbox, type Sandbox } from './git-fixtures'

// IDE-204: a build that is signed with the Developer ID of the owner has to be the build of a
// commit; with changes in files git knows, nobody can say afterwards what was signed.
describe('signing from a clean checkout', () => {
  let sandbox: Sandbox
  beforeEach(() => {
    sandbox = createSandbox()
  })
  afterEach(() => sandbox.dispose())

  it('lets a checkout without changes pass, also with an untracked file', () => {
    const repository = sandbox.repository('clean', { 'a.txt': 'a\n' })
    writeFileSync(join(repository, 'untracked.txt'), 'new')

    expect(() => requireCleanTree(repository, sandbox.env)).not.toThrow()
  })

  it('refuses a changed file and names it', () => {
    const repository = sandbox.repository('dirty', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
    writeFileSync(join(repository, 'b.txt'), 'changed\n')

    expect(() => requireCleanTree(repository, sandbox.env)).toThrow(/b\.txt/)
  })

  it('refuses a staged file', () => {
    const repository = sandbox.repository('staged', { 'a.txt': 'a\n' })
    writeFileSync(join(repository, 'a.txt'), 'changed\n')
    sandbox.git(repository, 'add', 'a.txt')

    expect(() => requireCleanTree(repository, sandbox.env)).toThrow(/a\.txt/)
  })

  it('has nothing to say about a folder that is no checkout', () => {
    expect(() => requireCleanTree(sandbox.folder('plain'), sandbox.env)).not.toThrow()
  })
})
