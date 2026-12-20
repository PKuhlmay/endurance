// The real servers behind the server host and a pipe, as the app starts them in utility processes
// (IDE-140), with `child_process.fork` refused as it is while the fuse `RunAsNode` is off. Slow
// (it starts the servers).
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveServerPaths } from '../../src/main/language/servers'
import { appVue, writeVueProject } from '../vue-project'
import { LanguageClient } from './language-client'
import { onWindows } from './mac-only'

const paths = resolveServerPaths(resolve(__dirname, '../..'))
const refuseFork = pathToFileURL(resolve(__dirname, 'refuse-fork.mjs')).href

const scriptError = "Type 'string' is not assignable to type 'number'."
const templateError =
  "Property 'missingField' does not exist on type '{ total: number; label: string; }'."

let box: string
let root: string
let client: LanguageClient | undefined

beforeEach(() => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-host-')))
  root = join(box, 'demo')
  client = undefined
})
afterEach(async () => {
  await client?.stop()
  rmSync(box, { recursive: true, force: true })
})

/** The client of a project that the servers are started on, through the host. */
function startedOn(options: { server?: 'scss' | 'python' } = {}): LanguageClient {
  client = new LanguageClient(root, paths, { ...options, viaHost: true })
  return client
}

describe('the setting of these tests', () => {
  it('refuses child_process.fork, as the packaged app does', () => {
    const run = spawnSync(process.execPath, ['--import', refuseFork, '-e', "require('node:child_process').fork('x.js')"], {
      encoding: 'utf8',
    })

    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('runAsNode fuse is disabled')
  })
})

describe('the servers behind the host', () => {
  it('check a Vue project: vtsls runs tsserver in a thread, and the Vue plugin and server work', async () => {
    writeVueProject(root)
    const server = startedOn()
    await server.start()
    const app = join(root, 'src/App.vue')
    const broken = appVue
      .replace('function describe', "const wrong: number = 'text'\nvoid wrong\n\nfunction describe")
      .replace('</footer>', '{{ counter.missingField }}</footer>')

    server.open(app, 'vue', broken)

    await vi.waitFor(() => expect(server.problems(app)?.toSorted()).toEqual([scriptError, templateError].toSorted()), {
      timeout: 60_000,
    })
    // The version is the one of the app, not the one vtsls ships: its settings reach tsserver too.
    const status = await server.ask<{ body?: { version?: string } }>('workspace/executeCommand', {
      command: 'typescript.tsserverRequest',
      arguments: ['status', {}],
    })
    expect(status.body?.version).toBe('6.0.3')
  }, 120_000)

  it.skipIf(onWindows)('start no process besides themselves: tsserver is not a child of vtsls', async () => {
    writeVueProject(root)
    const server = startedOn()
    await server.start()
    const app = join(root, 'src/App.vue')
    server.open(app, 'vue', appVue)
    await vi.waitFor(() => expect(server.problems(app)).toBeDefined(), { timeout: 60_000 })

    const [vtsls] = server.alive('typescript')
    expect(vtsls).toBeDefined()
    const children = (): string => {
      try {
        return execFileSync('pgrep', ['-P', String(vtsls)], { encoding: 'utf8' }).trim()
      } catch {
        // pgrep ends with 1 when it finds none.
        return ''
      }
    }
    expect(children()).toBe('')
  }, 120_000)

  it('start the SCSS server and pyright', async () => {
    mkdirSync(root)
    for (const name of ['scss', 'python'] as const) {
      const server = startedOn({ server: name })
      const answer = await server.start()

      expect(Object.keys((answer.result as { capabilities: object }).capabilities).length).toBeGreaterThan(5)
      await server.stop()
    }
  }, 120_000)
})
