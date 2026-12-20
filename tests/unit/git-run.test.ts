import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { errorDetail, runGitCommand } from '../../src/main/git/run'
import { resolve as writeOut } from '../../src/shared/i18n'
import { createSandbox, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

describe('how a git that did not end by itself is told apart (IDE-151)', () => {
  let sandbox: Sandbox
  beforeEach(() => {
    sandbox = createSandbox()
  })
  afterEach(() => sandbox.dispose())

  /** A "git" that ends as `body` says, found first in the PATH. */
  const fakeGit = (body: string): Record<string, string> => {
    const bin = sandbox.folder('bin')
    const script = join(bin, 'git')
    writeFileSync(script, `#!/bin/sh\n${body}\n`)
    chmodSync(script, 0o755)
    return { PATH: `${bin}:${sandbox.env.PATH}` }
  }

  const run = (env: Record<string, string>) =>
    runGitCommand({ args: ['status'], env, timeoutMs: 10_000, maxOutputBytes: 1024 })

  it.skipIf(onWindows)('calls a git that another process ended by a signal killed, not a failed start (not on Windows: a fake git script)', async () => {
    const result = await run(fakeGit('kill -KILL $$'))

    expect(result.failure).toBe('killed')
    expect(result.code).toBeNull()
    expect(writeOut('de', errorDetail(result))).toContain('beendet')
  })

  it('still says "not-found" for a git that is not there', async () => {
    const result = await run({ PATH: sandbox.folder('empty') })

    expect(result.failure).toBe('not-found')
  })
})
