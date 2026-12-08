// The real watch of a project folder. A Mac follows the path by itself; Linux watches the folder
// that was there, which these tests tell apart.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchRecursively, type TreeWatch } from '../../src/main/files/watcher'

let temp: string
let root: string
let tree: TreeWatch | undefined
let seen: (string | null)[]

beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-watch-')))
  root = join(temp, 'project')
  mkdirSync(root)
  seen = []
})
afterEach(() => {
  tree?.close()
  rmSync(temp, { recursive: true, force: true })
})

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300))

describe('watching a project folder', () => {
  it('goes on after the folder was moved away and put back', async () => {
    tree = watchRecursively(root, (filename) => seen.push(filename), () => {})
    await pause()

    renameSync(root, `${root}-away`)
    await pause()
    renameSync(`${root}-away`, root)
    // The return itself is news: whoever shows the folder has to look at it again.
    await vi.waitFor(() => expect(seen).toContain('project'))
    await pause()
    seen.length = 0
    writeFileSync(join(root, 'new.txt'), 'x')

    await vi.waitFor(() => expect(seen).toContain('new.txt'), { timeout: 3000 })
  })
})
