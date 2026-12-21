// The way from a hook of claude to Endurance: the settings, the command that claude runs
// (with the real /bin/sh and curl), and the endpoint that it posts to. No claude runs here.
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHookReceiver, type HookReceiver } from '../../src/main/claude/status/hook-receiver'
import { createHookService } from '../../src/main/claude/status/hook-service'
import {
  buildCurlConfig,
  buildHookCommand,
  buildHookSettings,
  subscribedHookEvents,
} from '../../src/main/claude/status/hook-settings'
import { onWindows } from './mac-only'

let box: string
let receiver: HookReceiver
const opened: (HookReceiver | Server)[] = []

beforeEach(() => {
  // As awkward as a home folder can be: spaces, quotes and what a shell would expand. Windows
  // allows no double quote in a name.
  const awkward = onWindows ? `it's my $HOME \`x\` folder` : `it's "my" $HOME \`x\` folder`
  box = join(mkdtempSync(join(tmpdir(), 'endurance-hooks-')), awkward)
  mkdirSync(box)
  receiver = createHookReceiver()
  opened.push(receiver)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const each of opened.splice(0)) {
    await new Promise<void>((resolve) => {
      if ('open' in each) void each.close().then(resolve)
      else each.close(() => resolve())
    })
  }
  rmSync(dirname(box), { recursive: true, force: true })
})

/** An endpoint that keeps what arrives. */
async function endpoint(of: HookReceiver = receiver) {
  const payloads: unknown[] = []
  const opening = await of.open((payload) => payloads.push(payload))
  return { ...opening, payloads }
}

interface Ran {
  status: number | null
  output: string
  ms: number
}

/** Runs a hook command as claude does: through the shell, with the payload on stdin. */
function runHook(command: string, input: string, env: NodeJS.ProcessEnv = {}): Promise<Ran> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], { env: { ...process.env, ...env } })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, output, ms: Date.now() - started }))
  })
}

/** A curl config for this URL, in the awkward folder; returns the hook command for it. */
function commandFor(url: string): string {
  const file = join(box, 'session.curl')
  writeFileSync(file, buildCurlConfig(url))
  return buildHookCommand(file)
}

interface Post {
  body?: string
  method?: string
  headers?: Record<string, string>
  /** Sends the body in pieces, without saying how long it is. */
  chunked?: boolean
}

/** The status the endpoint answers with, or "closed" if it hangs up without one. */
function post(url: string, { body = '{}', method = 'POST', headers = {}, chunked }: Post = {}) {
  return new Promise<number | 'closed'>((resolve) => {
    const sent = request(url, { method, headers, agent: false }, (response: IncomingMessage) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    sent.on('error', () => resolve('closed'))
    if (chunked) {
      sent.write(body.slice(0, 10))
      sent.end(body.slice(10))
    } else {
      sent.end(body)
    }
  })
}

describe('the settings that claude is given', () => {
  it('subscribe every event that the status is made of, with a short time limit', () => {
    expect([...subscribedHookEvents].sort()).toEqual(
      [
        'Elicitation',
        'ElicitationResult',
        'Notification',
        'PermissionDenied',
        'PermissionRequest',
        'PostToolBatch',
        'PostToolUse',
        'PostToolUseFailure',
        'PreToolUse',
        'SessionEnd',
        'SessionStart',
        'Stop',
        'StopFailure',
        'SubagentStart',
        'SubagentStop',
        'UserPromptSubmit',
      ].sort(),
    )
    const settings = buildHookSettings('/tmp/a.curl')
    expect(Object.keys(settings)).toEqual(['hooks'])
    expect(Object.keys(settings.hooks)).toEqual([...subscribedHookEvents])
    const command = buildHookCommand('/tmp/a.curl')
    for (const entry of Object.values(settings.hooks)) {
      expect(entry).toEqual([{ hooks: [{ type: 'command', command, timeout: 5 }] }])
    }
  })

  it('name a file for curl, so that no command line holds the token', async () => {
    const { url } = await endpoint()
    const token = url.split('/').at(-1) ?? ''

    expect(buildCurlConfig(url)).toBe(`url = "${url}"\n`)
    expect(JSON.stringify(buildHookSettings(join(box, 'session.curl')))).not.toContain(token)
    expect(commandFor(url)).not.toContain(token)
  })

  it.each([
    'http://192.168.0.2:80/abc',
    'http://localhost:80/abc',
    'https://127.0.0.1:80/abc',
    'http://127.0.0.1:80/abc"\nheader = "x',
    'http://127.0.0.1:80/',
  ])('refuses to send anything to %j', (url) => {
    expect(() => buildCurlConfig(url)).toThrow(/endpoint/)
  })
})

// The command is one for a POSIX shell; on Windows the hook starts curl.exe directly (IDE-120).
describe.skipIf(onWindows)('the hook command (not on Windows: needs /bin/sh and its curl)', () => {
  it('posts what it gets, says nothing and succeeds, whatever the path looks like', async () => {
    const { url, payloads } = await endpoint()
    const payload = { hook_event_name: 'Stop', text: 'Grüße; $(false) `x` \'"' }

    const ran = await runHook(commandFor(url), JSON.stringify(payload))

    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(payloads).toEqual([payload])
  })

  it('posts a large payload', async () => {
    const { url, payloads } = await endpoint()
    const payload = { text: 'x'.repeat(2_000_000) }

    const ran = await runHook(commandFor(url), JSON.stringify(payload))

    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(payloads).toEqual([payload])
    // Nothing waits for the server to ask for the body.
    expect(ran.ms).toBeLessThan(900)
  })

  it('succeeds in silence, and soon, if Endurance is gone', async () => {
    const { url } = await endpoint()
    const command = commandFor(url)
    await receiver.close()

    const ran = await runHook(command, '{}')

    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(ran.ms).toBeLessThan(900)
  })

  it('gives up after about a second if Endurance does not answer', async () => {
    const held: Socket[] = []
    const busy = createServer((socket) => held.push(socket))
    opened.push(busy)
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve))
    const { port } = busy.address() as AddressInfo

    const ran = await runHook(commandFor(`http://127.0.0.1:${port}/abc`), '{}')

    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(ran.ms).toBeGreaterThan(800)
    expect(ran.ms).toBeLessThan(2500)
    for (const socket of held) socket.destroy()
  })

  it('succeeds in silence if its file is gone', async () => {
    const ran = await runHook(buildHookCommand(join(box, 'gone.curl')), '{}')

    expect(ran).toMatchObject({ status: 0, output: '' })
  })

  it('is not changed by the curl settings of the user, nor by a proxy', async () => {
    const ours = await endpoint()
    const theirs = await endpoint()
    writeFileSync(join(box, '.curlrc'), `url = "${theirs.url}"\n`)

    const ran = await runHook(commandFor(ours.url), '{"a":1}', {
      CURL_HOME: box,
      HOME: box,
      http_proxy: 'http://127.0.0.1:9',
      ALL_PROXY: 'http://127.0.0.1:9',
    })

    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(ours.payloads).toEqual([{ a: 1 }])
    expect(theirs.payloads).toEqual([])
  })
})

describe('the endpoint', () => {
  it('has a long token of its own per session, on the loopback address', async () => {
    const one = await endpoint()
    const two = await endpoint()

    for (const { url } of [one, two]) {
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}$/)
    }
    expect(one.url).not.toBe(two.url)
    await expect(post(two.url, { body: '{"for":"two"}' })).resolves.toBe(204)
    expect([one.payloads, two.payloads]).toEqual([[], [{ for: 'two' }]])
  })

  const outside = Object.values(networkInterfaces())
    .flat()
    .find((each) => each?.family === 'IPv4' && !each.internal)?.address

  it.skipIf(!outside)('cannot be reached from another address of this Mac', async () => {
    const { url } = await endpoint()
    const port = Number(new URL(url).port)

    const reached = await new Promise<boolean>((resolve) => {
      const socket = connect({ host: outside, port, timeout: 1000 })
      const answer = (result: boolean) => () => {
        socket.destroy()
        resolve(result)
      }
      socket.on('connect', answer(true))
      socket.on('error', answer(false))
      socket.on('timeout', answer(false))
    })

    expect(reached).toBe(false)
  })

  it('takes nothing without the token of a session', async () => {
    const { url, payloads, release } = await endpoint()
    const base = new URL(url).origin

    await expect(post(`${base}/${'0'.repeat(64)}`)).resolves.toBe(404)
    await expect(post(`${base}/`)).resolves.toBe(404)
    await expect(post(`${url}/more`)).resolves.toBe(404)
    await expect(post(url, { method: 'PUT' })).resolves.toBe(404)
    release()
    await expect(post(url)).resolves.toBe(404)
    expect(payloads).toEqual([])
  })

  it('takes nothing from a web page, nor under another host name', async () => {
    const { url, payloads } = await endpoint()

    await expect(post(url, { headers: { Origin: 'https://example.com' } })).resolves.toBe(404)
    await expect(post(url, { headers: { Host: 'attacker.example' } })).resolves.toBe(404)
    expect(payloads).toEqual([])
  })

  it.each([false, true])('takes nothing over its size limit (chunked: %j)', async (chunked) => {
    const small = createHookReceiver({ bodyLimit: 100 })
    opened.push(small)
    const { url, payloads } = await endpoint(small)

    const answer = await post(url, { body: JSON.stringify({ a: 'x'.repeat(200) }), chunked })

    expect([413, 'closed']).toContain(answer)
    expect(payloads).toEqual([])
    await expect(post(url, { body: '{"a":1}', chunked })).resolves.toBe(204)
    expect(payloads).toEqual([{ a: 1 }])
  })

  it('goes on after junk, and after a listener that fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const heard: unknown[] = []
    const { url } = await receiver.open((payload) => {
      heard.push(payload)
      if (heard.length === 1) throw new Error('broken')
    })
    const { port } = new URL(url)
    // Not even HTTP.
    await new Promise<void>((resolve) => {
      const socket = connect({ host: '127.0.0.1', port: Number(port) })
      socket.on('error', () => resolve())
      socket.on('close', () => resolve())
      socket.resume()
      socket.write('\x00\x01 nonsense\r\n\r\n')
    })

    await expect(post(url, { body: '{"a":' })).resolves.toBe(204)
    await expect(post(url, { body: '{"a":1}' })).resolves.toBe(204)
    await expect(post(url, { body: '{"a":2}' })).resolves.toBe(204)

    expect(heard).toEqual([{ a: 1 }, { a: 2 }])
    // What arrived is not written to the log: it holds prompts and file contents.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('"a"')
  })

  it('hangs up on a request that does not arrive in time', async () => {
    const strict = createHookReceiver({ requestTimeoutMs: 300 })
    opened.push(strict)
    const { url, payloads } = await endpoint(strict)
    const { port, pathname, host } = new URL(url)
    const started = Date.now()

    await new Promise<void>((resolve) => {
      const socket = connect({ host: '127.0.0.1', port: Number(port) })
      socket.on('error', () => {})
      socket.on('close', () => resolve())
      socket.resume()
      socket.write(`POST ${pathname} HTTP/1.1\r\nHost: ${host}\r\nContent-Length: 50\r\n\r\n{`)
    })

    expect(Date.now() - started).toBeLessThan(3000)
    expect(payloads).toEqual([])
  })
})

describe('the hooks of a session', () => {
  const mode = (file: string): number => statSync(file).mode & 0o777

  function service() {
    const folder = join(box, 'claude-hooks')
    const hooks = createHookService(folder, receiver)
    return { folder, hooks }
  }

  /** The curl config that the settings of a session name. */
  function filesOf(settingsFile: string): { curl: string; url: string } {
    const curl = settingsFile.replace(/\.json$/, '.curl')
    return { curl, url: /url = "(.*)"/.exec(readFileSync(curl, 'utf8'))?.[1] ?? '' }
  }

  it.skipIf(onWindows)('are two files that only the user can read, in folders of the same kind (not on Windows: permission bits, /bin/sh)', async () => {
    const { folder, hooks } = service()
    const payloads: unknown[] = []

    const { settingsFile } = await hooks.open((payload) => payloads.push(payload))
    const { curl, url } = filesOf(settingsFile)

    expect(dirname(dirname(settingsFile))).toBe(folder)
    expect([mode(settingsFile), mode(curl)]).toEqual([0o600, 0o600])
    expect([mode(folder), mode(dirname(settingsFile))]).toEqual([0o700, 0o700])
    const settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as unknown
    expect(settings).toEqual(buildHookSettings(curl))
    // The command as it is in the file reaches the session.
    const ran = await runHook(buildHookSettings(curl).hooks.Stop?.[0]?.hooks[0]?.command ?? '', '1')
    expect(ran).toMatchObject({ status: 0, output: '' })
    expect(payloads).toEqual([1])
    expect(readFileSync(settingsFile, 'utf8')).not.toContain(url.split('/').at(-1))
  })

  // IDE-134: claude runs the hook in the project, where a relative PATH entry finds a "curl".
  it('on Windows never name a curl of the PATH: the one in System32 is started directly', () => {
    const command = buildHookSettings('C:\\data\\a.curl', 'win32', 'C:\\Windows', 'C:\\tools\\curl.exe').hooks
      .Stop?.[0]?.hooks[0]?.command

    expect(command).toBe('C:\\Windows\\System32\\curl.exe')
  })

  it.skipIf(onWindows)('name the curl that was found in the PATH by its place (not on Windows: there the hook starts curl.exe of System32 and needs no PATH, see above)', async () => {
    const hooks = createHookService(join(box, 'claude-hooks'), receiver, async () => '/opt/my tools/curl')

    const { settingsFile } = await hooks.open(() => {})
    const command = (JSON.parse(readFileSync(settingsFile, 'utf8')) as ReturnType<typeof buildHookSettings>).hooks
      .Stop?.[0]?.hooks[0]?.command

    expect(command?.startsWith("'/opt/my tools/curl' -q --silent")).toBe(true)
  })

  it('end with the session: the files go, and the endpoint is unknown', async () => {
    const { hooks } = service()
    const one = await hooks.open(() => {})
    const two = await hooks.open(() => {})
    const { curl, url } = filesOf(one.settingsFile)

    one.release()
    one.release()

    expect([existsSync(one.settingsFile), existsSync(curl)]).toEqual([false, false])
    expect(existsSync(two.settingsFile)).toBe(true)
    await expect(post(url)).resolves.toBe(404)
    await expect(post(filesOf(two.settingsFile).url)).resolves.toBe(204)
  })

  it('leave nothing behind when the app quits, and clear what a crash has left', async () => {
    const { folder, hooks } = service()
    // A run whose process is gone, one of a process that still runs, and something else.
    const gone = join(folder, '999999-00000000')
    const running = join(folder, `${process.ppid}-00000000`)
    const other = join(folder, 'notes')
    for (const each of [gone, running, other]) mkdirSync(each, { recursive: true })

    const { settingsFile } = await hooks.open(() => {})
    const { url } = filesOf(settingsFile)

    expect([gone, running, other].map(existsSync)).toEqual([false, true, true])

    hooks.dispose()

    expect(existsSync(dirname(settingsFile))).toBe(false)
    expect(readdirSync(folder).sort()).toEqual([`${process.ppid}-00000000`, 'notes'].sort())
    await expect(post(url)).resolves.toBe('closed')
  })
})
