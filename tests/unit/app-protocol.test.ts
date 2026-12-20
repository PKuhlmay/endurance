import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appPageUrl, resolveAppFile, serveAppFile } from '../../src/main/window/app-protocol'
import { onWindows } from './mac-only'

describe('files of the page', () => {
  let temp: string
  let root: string

  beforeEach(() => {
    temp = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-protocol-')))
    root = join(temp, 'renderer')
    mkdirSync(join(root, 'assets'), { recursive: true })
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>page</title>')
    writeFileSync(join(root, 'assets', 'index-1.js'), 'console.log(1)')
    writeFileSync(join(temp, 'secret.txt'), 'TOP-SECRET')
    mkdirSync(join(temp, 'secret-folder'))
    writeFileSync(join(temp, 'secret-folder', 'inner.txt'), 'TOP-SECRET-INNER')
    // A folder that only shares the start of the name with the root.
    mkdirSync(join(temp, 'renderer-other'))
    writeFileSync(join(temp, 'renderer-other', 'x.txt'), 'TOP-SECRET-NEIGHBOUR')
  })
  afterEach(() => rmSync(temp, { recursive: true, force: true }))

  const inside = (file: string | null): boolean => {
    if (file === null) return false
    const way = relative(root, file)
    return way !== '' && !way.startsWith('..') && !isAbsolute(way)
  }

  describe('which file an address means', () => {
    it('is the page for the address of the page and for the empty path', () => {
      expect(resolveAppFile(root, appPageUrl)).toBe(join(root, 'index.html'))
      expect(resolveAppFile(root, 'endurance://app/')).toBe(join(root, 'index.html'))
      expect(resolveAppFile(root, 'endurance://app')).toBe(join(root, 'index.html'))
    })

    it('is the file below the folder, without query and hash', () => {
      expect(resolveAppFile(root, 'endurance://app/assets/index-1.js')).toBe(
        join(root, 'assets', 'index-1.js'),
      )
      expect(resolveAppFile(root, 'endurance://app/assets/index-1.js?v=2#top')).toBe(
        join(root, 'assets', 'index-1.js'),
      )
    })

    it.each([
      ['a plain parent folder', 'endurance://app/../secret.txt'],
      ['an encoded parent folder', 'endurance://app/%2e%2e/secret.txt'],
      ['an encoded parent folder in capitals', 'endurance://app/%2E%2E/secret.txt'],
      ['a parent folder behind a folder', 'endurance://app/assets/../../secret.txt'],
      ['an encoded slash', 'endurance://app/..%2fsecret.txt'],
      ['an encoded slash in capitals', 'endurance://app/..%2Fsecret.txt'],
      ['only an encoded slash', 'endurance://app/assets%2findex-1.js'],
      ['an encoded backslash', 'endurance://app/..%5csecret.txt'],
      ['a backslash', 'endurance://app/..\\secret.txt'],
      ['a null byte', 'endurance://app/index.html%00.png'],
      ['a double slash', 'endurance://app//etc/passwd'],
      ['a drive', 'endurance://app/C:/Windows/win.ini'],
    ])('never leaves the folder: %s', (_name, url) => {
      const file = resolveAppFile(root, url)

      expect(file === null || inside(file), `${url} → ${file}`).toBe(true)
      if (file !== null) expect(file).not.toBe(join(temp, 'secret.txt'))
    })

    it.each([
      ['an encoded parent folder', 'endurance://app/%2e%2e/secret.txt'],
      ['an encoded slash', 'endurance://app/..%2fsecret.txt'],
      ['an encoded backslash', 'endurance://app/..%5csecret.txt'],
      ['a backslash', 'endurance://app/..\\secret.txt'],
      ['a null byte', 'endurance://app/index.html%00.png'],
    ])('refuses what is built to get past a check: %s', (_name, url) => {
      expect(resolveAppFile(root, url)).toBeNull()
    })

    it.each([
      ['another host of the scheme', 'endurance://evil/index.html'],
      ['a host that starts like ours', 'endurance://app.evil/index.html'],
      ['a host with a port', 'endurance://app:8080/index.html'],
      ['a user name', 'endurance://someone@app/index.html'],
      ['no host', 'endurance:///index.html'],
      ['another scheme', 'https://app/index.html'],
      ['a file address', 'file:///etc/passwd'],
      ['nothing that is an address', 'not a url'],
    ])('refuses %s', (_name, url) => {
      expect(resolveAppFile(root, url)).toBeNull()
    })
  })

  describe('the answer to a request', () => {
    const ask = (url: string, method = 'GET'): Promise<Response> =>
      serveAppFile(root, new Request(url, { method }))

    it('is the page, with its type and the policy that the page runs under', async () => {
      const response = await ask(appPageUrl)

      expect(response.status).toBe(200)
      expect(await response.text()).toBe('<!doctype html><title>page</title>')
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it.each([
      ['assets/a.js', 'text/javascript; charset=utf-8'],
      ['assets/a.css', 'text/css; charset=utf-8'],
      ['assets/a.woff2', 'font/woff2'],
      ['assets/a.woff', 'font/woff'],
      ['assets/a.ttf', 'font/ttf'],
      ['licenses/a.txt', 'text/plain; charset=utf-8'],
      ['assets/a.map', 'application/json; charset=utf-8'],
      ['assets/a.bin', 'application/octet-stream'],
    ])('names the type of %s', async (name, type) => {
      mkdirSync(join(root, 'licenses'), { recursive: true })
      writeFileSync(join(root, name), 'x')

      expect((await ask(`endurance://app/${name}`)).headers.get('content-type')).toBe(type)
    })

    it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'])('refuses %s', async (method) => {
      const response = await ask(appPageUrl, method)

      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe('GET')
      expect(await response.text()).toBe('')
    })

    it('says the file is not there, for a missing file and for a folder', async () => {
      expect((await ask('endurance://app/missing.js')).status).toBe(404)
      expect((await ask('endurance://app/assets')).status).toBe(404)
      expect((await ask('endurance://app/assets/')).status).toBe(404)
    })

    it('refuses what leaves the folder, without a word of what is there', async () => {
      for (const url of [
        'endurance://app/%2e%2e/secret.txt',
        'endurance://app/..%2fsecret.txt',
        'endurance://app/..%5csecret.txt',
        'endurance://app/../secret.txt',
        'endurance://evil/index.html',
        'endurance://app:81/index.html',
      ]) {
        const response = await ask(url)
        expect(await response.text(), url).not.toContain('SECRET')
        expect(response.status, url).not.toBe(200)
      }
    })

    it.skipIf(onWindows)('refuses a link to a file outside the folder', async () => {
      symlinkSync(join(temp, 'secret.txt'), join(root, 'assets', 'link.txt'))

      const response = await ask('endurance://app/assets/link.txt')

      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain('SECRET')
    })

    it.skipIf(onWindows)('refuses a file behind a link to a folder outside', async () => {
      symlinkSync(join(temp, 'secret-folder'), join(root, 'assets', 'folder'))

      const response = await ask('endurance://app/assets/folder/inner.txt')

      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain('SECRET')
    })

    it.skipIf(onWindows)('follows a link that stays inside the folder', async () => {
      symlinkSync(join(root, 'assets', 'index-1.js'), join(root, 'assets', 'same.js'))

      expect(await (await ask('endurance://app/assets/same.js')).text()).toBe('console.log(1)')
    })

    it.skipIf(onWindows)('works when the folder itself is reached through a link', async () => {
      const alias = join(temp, 'alias')
      symlinkSync(root, alias)

      const response = await serveAppFile(alias, new Request(appPageUrl))

      expect(response.status).toBe(200)
    })
  })
})
