// The process of a server in a utility process (IDE-140): its pipe, its streams and its end. The
// utility process is a plain Node process that stands in for it (`fake-pipe-server.mts`).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pipeArguments } from '../../src/main/language/server-process'
import type { LaunchSpec } from '../../src/main/language/servers'
import { UtilityServer, type UtilityHandle, type UtilityRuntime } from '../../src/main/language/utility-process'

const fakeServer = resolve(__dirname, 'fake-pipe-server.mts')

describe('pipeArguments', () => {
  it('puts the pipe where the server was told to use standard input and output', () => {
    expect(pipeArguments(['--stdio', '--tsdk=/x'], '/p/s')).toEqual(['--pipe=/p/s', '--tsdk=/x'])
  })

  it('adds the pipe to a server that was not told, and leaves one that has a pipe alone', () => {
    expect(pipeArguments(['--loglevel', 'info'], '/p/s')).toEqual(['--loglevel', 'info', '--pipe=/p/s'])
    expect(pipeArguments(['--pipe=/other'], '/p/s')).toEqual(['--pipe=/other'])
  })
})

const spec: LaunchSpec = {
  label: 'typescript',
  script: '/servers/vtsls.js',
  args: ['--stdio', '--tsdk=/ts'],
  cwd: process.cwd(),
  settings: {},
}

let started: UtilityHandle[] = []
const forks = vi.fn()

/** A runtime whose utility process is the fake server, started with Node. */
const runtime = (): UtilityRuntime => ({
  fork: (module, args, options) => {
    forks(module, args, options)
    const child = spawn(process.execPath, [module, ...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: 'pipe',
    })
    started.push(child)
    return child
  },
  host: fakeServer,
  platform: process.platform,
})

const launch = (): UtilityServer => new UtilityServer(spec, { PATH: process.env['PATH'] }, runtime())

/** What a stream gives until `done` finds what it waits for. */
function collect(stream: { on(event: 'data', listener: (chunk: Buffer) => void): unknown }): () => string {
  let text = ''
  stream.on('data', (chunk) => (text += chunk.toString()))
  return () => text
}

afterEach(() => {
  for (const child of started) child.kill()
  started = []
  forks.mockClear()
})

describe('UtilityServer', () => {
  it('connects the streams to the server: what is written to stdin comes back as stdout', async () => {
    const server = launch()
    const stdout = collect(server.stdout)

    server.stdin.write('ping\n')

    await vi.waitFor(() => expect(stdout()).toBe('PING\n'))
    server.kill()
  })

  it('starts the host with the script, and the pipe instead of standard input and output', async () => {
    const server = launch()
    const stderr = collect(server.stderr)

    await vi.waitFor(() => expect(stderr()).toContain('arguments='))

    expect(forks).toHaveBeenCalledOnce()
    const [module, args, options] = forks.mock.calls[0] as [string, string[], Record<string, unknown>]
    expect(module).toBe(fakeServer)
    expect(args[0]).toBe('/servers/vtsls.js')
    expect(args.filter((arg) => arg.startsWith('--pipe='))).toHaveLength(1)
    expect(args).not.toContain('--stdio')
    expect(stderr()).toContain('arguments=["/servers/vtsls.js","--tsdk=/ts"]')
    expect(options).toMatchObject({ cwd: spec.cwd, stdio: 'pipe', serviceName: 'Endurance typescript' })
    expect((options['env'] as Record<string, string>)['ENDURANCE_LANGUAGE_SERVER']).toBe('vtsls.js')
    server.kill()
  })

  it('gives what the process prints, on either stream, as stderr', async () => {
    const server = launch()
    const stderr = collect(server.stderr)

    await vi.waitFor(() => expect(stderr()).toContain('hello from the standard output'))

    expect(stderr()).toContain('pipe=')
    server.kill()
  })

  it('reports the end of the process once, then closes, and takes the pipe away', async () => {
    const server = launch()
    const stderr = collect(server.stderr)
    const events: string[] = []
    server.once('exit', (code: number | null) => events.push(`exit ${String(code)}`))
    server.once('close', () => events.push('close'))
    await vi.waitFor(() => expect(stderr()).toContain('pipe='))
    const pipe = /pipe=(.*)\n/.exec(stderr())?.[1] ?? ''
    if (process.platform !== 'win32') expect(existsSync(dirname(pipe))).toBe(true)

    server.stdin.write('quit\n')

    await vi.waitFor(() => expect(events).toEqual(['exit 4', 'close']))
    if (process.platform !== 'win32') expect(existsSync(dirname(pipe))).toBe(false)
  })

  it('ends a process that is killed, whichever the signal', async () => {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      const server = launch()
      const stderr = collect(server.stderr)
      const ended = new Promise<void>((done) => server.once('exit', () => done()))
      await vi.waitFor(() => expect(stderr()).toContain('pipe='))

      server.kill(signal)

      await ended
    }
  })

  it('starts nothing when it is killed before the pipe is there', async () => {
    const server = launch()
    const ended = new Promise<void>((done) => server.once('exit', () => done()))

    server.kill()

    await ended
    expect(forks).not.toHaveBeenCalled()
  })

  it('reports an error like a child process does when the process cannot be started', async () => {
    const failing: UtilityRuntime = {
      ...runtime(),
      fork: () => {
        throw new Error('no utility process')
      },
    }
    const server = new UtilityServer(spec, {}, failing)

    const error = await new Promise<Error>((done) => server.once('error', done))

    expect(error.message).toBe('no utility process')
  })
})
