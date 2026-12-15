import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { openHtmlFile, registerHtmlLinkIpc } from '../../src/main/terminal/html-link'
import { terminalChannels } from '../../src/shared/terminal'
import { onWindows } from './mac-only'

let base: string
const open = vi.fn<(url: string) => Promise<void>>(async () => {})

beforeEach(() => {
  // `.native`: on Windows the temp folder has a short 8.3 name that only the native call expands.
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-html-link-')))
  open.mockClear()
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

    await expect(openHtmlFile(page, open)).resolves.toEqual({ ok: true })
    await expect(openHtmlFile(old, open)).resolves.toEqual({ ok: true })

    const folder = pathToFileURL(base).href
    expect(open.mock.calls).toEqual([
      [`${folder}/other-repo/report.html`],
      [`${folder}/old/INDEX.HTM`],
    ])
  })

  it.skipIf(onWindows)('escapes umlauts, # and ? so that they stay in the path (not on Windows: no ? in a file name)', async () => {
    const page = file('Ärger/Größe#1?.html')

    await openHtmlFile(page, open)

    expect(open).toHaveBeenCalledExactlyOnceWith(
      `${pathToFileURL(base).href}/%C3%84rger/Gr%C3%B6%C3%9Fe%231%3F.html`,
    )
    const [url] = open.mock.calls[0] ?? []
    expect(fileURLToPath(url ?? '')).toBe(page)
  })

  it('opens the target of a link that leads to a page, not the link', async () => {
    const page = file('real/page.html')
    symlinkSync(page, at('inner.html'))

    await expect(openHtmlFile(at('inner.html'), open)).resolves.toEqual({ ok: true })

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
      await expect(openHtmlFile(path, open), path).rejects.toThrow('Not an HTML file')
    }

    expect(open).not.toHaveBeenCalled()
  })

  it('takes only absolute paths without NUL', async () => {
    file('page.html')
    const previous = process.cwd()
    process.chdir(base)
    try {
      await expect(openHtmlFile('page.html', open)).rejects.toThrow('Not an absolute path')
      await expect(openHtmlFile('./page.html', open)).rejects.toThrow('Not an absolute path')
    } finally {
      process.chdir(previous)
    }
    await expect(openHtmlFile(`${at('page.html')}\0.txt`, open)).rejects.toThrow()
    await expect(openHtmlFile(`${at('secret.txt')}\0.html`, open)).rejects.toThrow('NUL')

    expect(open).not.toHaveBeenCalled()
  })

  it('says missing for a file that is gone, a folder and a link that leads nowhere', async () => {
    mkdirSync(at('folder.html'))
    symlinkSync(at('gone.html'), at('dangling.html'))

    for (const path of [at('gone.html'), at('folder.html'), at('dangling.html'), at('no/such/a.html')]) {
      await expect(openHtmlFile(path, open), path).resolves.toEqual({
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

    await expect(openHtmlFile(page, open)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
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
    registerHtmlLinkIpc(ipc, open)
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
