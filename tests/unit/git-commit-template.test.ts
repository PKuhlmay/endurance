import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCommitTemplates } from '../../src/main/git/commit-template'
import { gitCommitChannels } from '../../src/shared/git-commit'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

vi.mock('electron', () => ({ dialog: {} }))

// Absolute and clean on every system: on Windows a path needs a drive, `/p/old` is not one.
const root = process.platform === 'win32' ? 'C:\\p' : '/p'
const old = join(root, 'old')
const older = join(root, 'older')
const fresh = join(root, 'new')

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'endurance-template-'))
  file = join(folder, 'commit-template-folders.json')
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('the folders that have the commit template (IDE-193)', () => {
  it('keeps it on for the folders that were known before there was a choice, once', () => {
    const first = createCommitTemplates(file, () => [old, older])
    expect(first.isOn(old)).toBe(true)
    expect(first.isOn(older)).toBe(true)
    // Written at once: a folder opened later is never taken for one of the old ones.
    expect(existsSync(file)).toBe(true)

    const second = createCommitTemplates(file, () => [old, older, fresh])
    expect(second.isOn(old)).toBe(true)
    expect(second.isOn(fresh)).toBe(false)
  })

  it('is off for a folder that is new', () => {
    const templates = createCommitTemplates(file, () => [])
    expect(templates.isOn(fresh)).toBe(false)
  })

  it('remembers a choice, in both directions', () => {
    const templates = createCommitTemplates(file, () => [old])
    templates.set(fresh, true)
    templates.set(old, false)

    const again = createCommitTemplates(file, () => [old])
    expect(again.isOn(fresh)).toBe(true)
    expect(again.isOn(old)).toBe(false)
  })

  it('does not switch the template on again for the old folders when the file is damaged', () => {
    writeFileSync(file, '{ not json')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const templates = createCommitTemplates(file, () => [old])
    expect(templates.isOn(old)).toBe(false)
    // The damaged file is not overwritten before the user chooses: then a copy is kept.
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
    templates.set(fresh, true)
    expect(readdirSync(folder).some((name) => name.includes('.damaged-'))).toBe(true)
  })
})

describe('the channels', () => {
  let sandbox: Sandbox
  let app: GitApp
  beforeEach(() => {
    sandbox = createSandbox()
    app = createGitApp(sandbox, {
      commitTemplates: createCommitTemplates(file, () => []),
    })
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  it('answers for the project, and keeps the choice by its folder', async () => {
    const project = await app.open(sandbox.repository('r', { 'a.txt': 'a\n' }))
    expect(await app.invoke(gitCommitChannels.template, project.id)).toBe(false)

    await app.invoke(gitCommitChannels.setTemplate, project.id, true)

    expect(await app.invoke(gitCommitChannels.template, project.id)).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ folders: [project.root] })
  })

  it('knows nothing of a project that is not open', async () => {
    expect(await app.invoke(gitCommitChannels.template, 'nope')).toBe(false)
    await app.invoke(gitCommitChannels.setTemplate, 'nope', true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ folders: [] })
  })
})
