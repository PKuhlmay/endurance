import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import {
  openHtmlFile,
  registerHtmlLinkIpc,
  type HtmlLinkContext,
} from '../../src/main/terminal/html-link'
import { terminalChannels } from '../../src/shared/terminal'
import { onWindows } from './mac-only'

// The calls that reach the file system are counted: a path over the network must reach none.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, realpath: vi.fn(actual.realpath), stat: vi.fn(actual.stat) }
})

let base: string
const open =vi.fn<(url: string) => Promise<void>>(async () => {})
const ask = vi.fn<(path: string) => Promise<boolean>>(async () => true)
// The folder of the test is an open project, so that its pages open without a question.
const context: HtmlLinkContext = { folders: () => [base], ask }

beforeEach(() => {
  // `.native`: on Windows the temp folder has a short 8.3 name that only the native call expands.
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-html-link-')))
  open.mockClear()
  ask.mockReset().mockResolvedValue(true)
  vi.mocked(files.realpath).mockClear()
  vi.mocked(files.stat).mockClear()
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const at = (...parts: string[]): string => join(base, ...parts)
function file(path: string, content = '<p>page</p>'): string {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), content)
  return at(path)
}

describe('opening an HTML file from the terminal', () => {
  it('opens the file as a file:// address, also for .htm and any case', async () => {
    const page = file('other-repo/report.html')
    const old = file('old/INDEX.HTM')

    await expect(openHtmlFile(page, open, context)).resolves.toEqual({ ok: true })
    await expect(openHtmlFile(old, open, context)).resolves.toEqual({ ok: true })

    const folder = pathToFileURL(base).href
    expect(open.mock.calls).toEqual([
      [`${folder}/other-repo/report.html`],
      [`${folder}/old/INDEX.HTM`],
    ])
  })

  it.skipIf(onWindows)('escapes umlauts, # and ? so that they stay in the path (not on Windows: no ? in a file name)', async () => {
    const page = file('Ärger/Größe#1?.html')

    await openHtmlFile(page, open, context)

    expect(open).toHaveBeenCalledExactlyOnceWith(
      `${pathToFileURL(base).href}/%C3%84rger/Gr%C3%B6%C3%9Fe%231%3F.html`,
    )
    const [url] = open.mock.calls[0] ?? []
    expect(fileURLToPath(url ?? '')).toBe(page)
  })

  it('opens the target of a link that leads to a page, not the link', async () => {
    const page = file('real/page.html')
    symlinkSync(page, at('inner.html'))

    await expect(openHtmlFile(at('inner.html'), open, context)).resolves.toEqual({ ok: true })

    expect(open).toHaveBeenCalledExactlyOnceWith(pathToFileURL(page).href)
  })

  it('opens nothing that is not a page, also when a link makes it look like one', async () => {
    const secret = file('secret.txt', 'secret')
    const program = file('tool.command', '#!/bin/sh')
    symlinkSync(secret, at('looks-like.html'))
    symlinkSync(program, at('tool.htm'))
    const page = file('page.html')
    symlinkSync(page, at('page.txt'))

    for (const path of [
      secret,
      program,
      at('looks-like.html'),
      at('tool.htm'),
      at('page.txt'),
      at('page.html.bak'),
      at('.html'),
    ]) {
      await expect(openHtmlFile(path, open, context), path).rejects.toThrow('Not an HTML file')
    }

    expect(open).not.toHaveBeenCalled()
  })

  it('takes only absolute paths without NUL', async () => {
    file('page.html')
    const previous = process.cwd()
    process.chdir(base)
    try {
      await expect(openHtmlFile('page.html', open, context)).rejects.toThrow('Not an absolute path')
      await expect(openHtmlFile('./page.html', open, context)).rejects.toThrow('Not an absolute path')
    } finally {
      process.chdir(previous)
    }
    await expect(openHtmlFile(`${at('page.html')}\0.txt`, open, context)).rejects.toThrow()
    await expect(openHtmlFile(`${at('secret.txt')}\0.html`, open, context)).rejects.toThrow('NUL')

    expect(open).not.toHaveBeenCalled()
  })

  it('says missing for a file that is gone, a folder and a link that leads nowhere', async () => {
    mkdirSync(at('folder.html'))
    symlinkSync(at('gone.html'), at('dangling.html'))

    for (const path of [at('gone.html'), at('folder.html'), at('dangling.html'), at('no/such/a.html')]) {
      await expect(openHtmlFile(path, open, context), path).resolves.toEqual({
        ok: false,
        reason: 'missing',
      })
    }

    expect(open).not.toHaveBeenCalled()
  })

  it('reports a browser that cannot be started as a failure', async () => {
    const page = file('page.html')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    open.mockRejectedValueOnce(new Error('no browser'))

    await expect(openHtmlFile(page, open, context)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})

describe('which pages open without a question (IDE-139)', () => {
  it('rejects a path over the network or to a device before the file system hears of it', async () => {
    for (const path of [
      '\\\\attacker\\share\\report.html',
      '//attacker/share/report.html',
      '\\\\?\\UNC\\attacker\\share\\report.html',
      '\\\\.\\pipe\\report.html',
      '/net/attacker/report.html',
    ]) {
      await expect(openHtmlFile(path, open, context), path).rejects.toThrow('Not a local path')
    }

    expect(files.realpath).not.toHaveBeenCalled()
    expect(files.stat).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('opens a page of a project, or of the folder a session runs in, without a question', async () => {
    const copy = file('copy/page.html')

    await expect(
      openHtmlFile(copy, open, { folders: () => [at('copy')], ask }),
    ).resolves.toEqual({ ok: true })
    await expect(openHtmlFile(file('project/a.html'), open, context)).resolves.toEqual({ ok: true })

    expect(ask).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('asks before it looks at a page outside of every folder, and opens it on a yes', async () => {
    const page = file('elsewhere/report.html')
    ask.mockImplementationOnce(async () => {
      // Nothing was probed while the user decides.
      expect(files.realpath).not.toHaveBeenCalled()
      return true
    })

    await expect(
      openHtmlFile(page, open, { folders: () => [at('project')], ask }),
    ).resolves.toEqual({ ok: true })

    expect(ask).toHaveBeenCalledExactlyOnceWith(page)
    expect(open).toHaveBeenCalledExactlyOnceWith(pathToFileURL(page).href)
  })

  it('opens nothing and probes nothing if the user says no', async () => {
    const page = file('elsewhere/report.html')
    ask.mockResolvedValueOnce(false)

    await expect(
      openHtmlFile(page, open, { folders: () => [at('project')], ask }),
    ).resolves.toEqual({ ok: false, reason: 'cancelled' })

    expect(files.realpath).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it.skipIf(onWindows)('asks once more for a link inside a project that leads out of it (not on Windows: symbolic links)', async () => {
    const target = file('elsewhere/report.html')
    mkdirSync(at('project'))
    symlinkSync(target, at('project/inner.html'))
    ask.mockResolvedValueOnce(false)

    await expect(
      openHtmlFile(at('project/inner.html'), open, { folders: () => [at('project')], ask }),
    ).resolves.toEqual({ ok: false, reason: 'cancelled' })

    expect(ask).toHaveBeenCalledExactlyOnceWith(target)
    expect(open).not.toHaveBeenCalled()
  })
})

describe('the channel', () => {
  interface Registered {
    guards: Guard<unknown>[]
    handler(...args: unknown[]): Promise<unknown>
  }
  const registered = new Map<string, Registered>()
  const ipc: IpcRegistrar = {
    on: () => {},
    handle: (channel, guards, handler) => {
      registered.set(channel, {
        guards: guards as Guard<unknown>[],
        handler: handler as unknown as Registered['handler'],
      })
    },
  }

  it('takes one text and opens the page through the opener', async () => {
    registerHtmlLinkIpc(ipc, open, context)
    const channel = registered.get(terminalChannels.openHtml)
    const page = file('page.html')

    expect(channel?.guards).toHaveLength(1)
    expect(channel?.guards[0]?.(page)).toBe(true)
    expect(channel?.guards[0]?.(42)).toBe(false)
    expect(channel?.guards[0]?.(undefined)).toBe(false)
    await expect(channel?.handler(page)).resolves.toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith(pathToFileURL(page).href)
  })
})
