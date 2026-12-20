// `pnpm test:update` (IDE-201): the update, as far as it can be run without a signed app. A
// server on 127.0.0.1 serves a release of the files that the release scripts make (the installer
// names of release-assets.mts, the update files of update-feed.mts, checked by
// check-release-files.mts). An Electron main process without a window (update-run-main.mts) asks
// it with the code of the app (src/main/update/updater.ts) and the real electron-updater, and
// downloads what it offers. Everything lives in a temporary folder: the home folder of the run,
// the data folder (ENDURANCE_USER_DATA) and the download cache are there, and nothing is sent
// anywhere but to this machine. It never starts an installed Endurance and never installs.
//
// What this does not reach: the install itself. On a Mac that is Squirrel.Mac, which only takes an
// update that is signed with the identity of the running app; the files here are not. The run
// therefore ends, on a Mac, with Squirrel's refusal after a download that electron-updater has
// checked, and that refusal is what the run expects. The steps for the real thing are in
// docs/release.md.
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { checkReleaseFiles, expectedReleaseFiles } from './check-release-files.mts'
import { writeUpdateFeed } from './update-feed.mts'

const root = resolve(import.meta.dirname, '..')
/** The version the feed offers. */
const offered = '9.9.9'
const platform = process.platform
const arch = process.arch

interface Event {
  event: string
  [key: string]: unknown
}

interface Scenario {
  name: string
  /** The version of the app that asks. */
  appVersion: string
  /** Installers the server answers with changed bytes. */
  tamper?: string[]
  /** Files the server does not have. */
  missing?: string[]
  /** What has to have happened; returns the problems. */
  expect(events: Event[], context: { installer: string; downloaded: string | null }): string[]
}

const has = (events: Event[], name: string): Event | undefined => events.find(({ event }) => event === name)

const scenarios: Scenario[] = [
  {
    name: 'the feed offers a newer version: it is found, downloaded and checked',
    appVersion: '1.0.0',
    expect(events, { installer, downloaded }) {
      const problems: string[] = []
      if (has(events, 'checked')?.['version'] !== offered) problems.push(`the check did not find ${offered}`)
      const failed = has(events, 'download-failed')
      // A Mac goes on to Squirrel.Mac after the download, which refuses a file that is not signed
      // like the app; any other end of the download is a failure.
      if (failed !== undefined && platform !== 'darwin') problems.push(`the download failed: ${String(failed['message'])}`)
      if (failed !== undefined && /checksum|404|ENOENT/i.test(String(failed['message']))) {
        problems.push(`the download failed: ${String(failed['message'])}`)
      }
      if (downloaded === null) problems.push(`${installer} is not in the download cache`)
      return problems
    },
  },
  {
    name: 'the app already has this version: nothing is offered',
    appVersion: offered,
    expect(events) {
      return has(events, 'checked')?.['version'] === null ? [] : ['the check offered a version']
    },
  },
  {
    name: 'an installer that is not the one in the feed (changed bytes) is refused, not installed',
    appVersion: '1.0.0',
    tamper: ['installer'],
    expect(events) {
      const failed = has(events, 'download-failed')
      return failed?.['code'] === 'ERR_CHECKSUM_MISMATCH'
        ? []
        : [`expected a checksum error, got ${failed === undefined ? 'none' : String(failed['message'])}`]
    },
  },
  {
    name: 'a feed that names a file the release does not have fails the download, and the app goes on',
    appVersion: '1.0.0',
    missing: ['installer'],
    expect(events) {
      const failed = has(events, 'download-failed')
      return failed === undefined ? ['the download did not fail'] : []
    },
  },
  {
    name: 'a release without the update file: the check fails and says so',
    appVersion: '1.0.0',
    missing: ['feed'],
    expect(events) {
      return has(events, 'check-failed') === undefined ? ['the check did not fail'] : []
    },
  },
]

/** The first file called `name` below `folder`. */
function find(folder: string, name: string): string | null {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      const found = find(path, name)
      if (found !== null) return found
    } else if (entry.name === name) return path
  }
  return null
}

const sha512 = (path: string): string => createHash('sha512').update(readFileSync(path)).digest('base64')

function serve(folder: string, hidden: Set<string>, changed: Set<string>): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    const name = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/').replace(/^\//, '')
    if (hidden.has(name) || !/^[\w.-]+$/.test(name)) {
      response.writeHead(404).end()
      return
    }
    try {
      const body = readFileSync(join(folder, name))
      // Same length, other bytes: what a swapped file looks like.
      const sent = changed.has(name) ? Buffer.concat([Buffer.from([body[0] === 0 ? 1 : 0]), body.subarray(1)]) : body
      response.writeHead(200, { 'Content-Length': sent.length, 'Content-Type': 'application/octet-stream' })
      response.end(sent)
    } catch {
      response.writeHead(404).end()
    }
  })
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      done({ server, url: `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}` })
    }),
  )
}

/** The harness as one file for Electron, with the app's own updater code inside and electron-updater left out. */
async function bundleHarness(into: string): Promise<void> {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    build: {
      ssr: join(root, 'scripts', 'update-run-main.mts'),
      outDir: into,
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: 'main.cjs' }, external: ['electron', 'electron-updater'] },
    },
    ssr: { noExternal: true, external: ['electron', 'electron-updater'] },
  })
}

function runElectron(
  electron: string,
  appFolder: string,
  environment: NodeJS.ProcessEnv,
): Promise<{ events: Event[]; output: string }> {
  return new Promise((done, fail) => {
    const child = spawn(electron, [appFolder], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const collect = (chunk: Buffer): void => {
      output += chunk.toString()
      // Electron stays up after an error while it loads the main file.
      if (output.includes('App threw an error during load')) child.kill('SIGKILL')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error(`The run did not end within 90 s. Output:\n${output}`))
    }, 90_000)
    child.once('error', fail)
    child.once('exit', () => {
      clearTimeout(timer)
      const events = output
        .split('\n')
        .filter((line) => line.startsWith('UPDATE-RUN '))
        .map((line) => JSON.parse(line.slice('UPDATE-RUN '.length)) as Event)
      done({ events, output })
    })
  })
}

const work = mkdtempSync(join(tmpdir(), 'endurance-update-run-'))
let failures = 0
try {
  const release = join(work, 'release')
  mkdirSync(release)
  const { installers, feeds } = expectedReleaseFiles(offered)
  const own = feeds.find((each) => each.platform === platform && each.arch === arch)
  if (own === undefined) {
    throw new Error(`A release has no installer for ${platform}-${arch}; the run needs one of the systems it is made on.`)
  }
  for (const name of installers) writeFileSync(join(release, name), randomBytes(200_000))
  for (const each of feeds) writeUpdateFeed(join(release, each.installer), { version: offered, ...each })
  const problems = checkReleaseFiles(release, offered)
  if (problems.length > 0) throw new Error(`The files of the run are wrong: ${problems.join(' ')}`)

  const bundle = join(work, 'bundle')
  await bundleHarness(bundle)
  const electron = createRequire(import.meta.url)('electron') as string

  for (const scenario of scenarios) {
    const folder = join(work, `scenario-${scenarios.indexOf(scenario)}`)
    const home = join(folder, 'home')
    const app = join(folder, 'app')
    mkdirSync(home, { recursive: true })
    mkdirSync(app)
    // The version of the app that asks is the one of this package.json.
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'endurance-update-run', version: scenario.appVersion, main: 'main.cjs' }))
    writeFileSync(join(app, 'main.cjs'), readFileSync(join(bundle, 'main.cjs')))
    // electron-updater is the one package the bundle leaves out, as in the app.
    symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'), 'dir')

    const hidden = new Set<string>()
    const changed = new Set<string>()
    if (scenario.missing?.includes('installer')) hidden.add(own.installer)
    if (scenario.missing?.includes('feed')) hidden.add(own.feed)
    if (scenario.tamper?.includes('installer')) changed.add(own.installer)
    const { server, url } = await serve(release, hidden, changed)
    // What a packaged app has as `app-update.yml` (updater-package.mts); an app that is not
    // packaged reads this file instead.
    writeFileSync(join(app, 'dev-app-update.yml'), `provider: generic\nurl: ${url}\nupdaterCacheDirName: endurance-update-run-updater\n`)
    try {
      const { events, output } = await runElectron(electron, app, {
        PATH: process.env['PATH'],
        HOME: home,
        USERPROFILE: home,
        LOCALAPPDATA: join(home, 'AppData', 'Local'),
        APPDATA: join(home, 'AppData', 'Roaming'),
        XDG_CACHE_HOME: join(home, '.cache'),
        DISPLAY: process.env['DISPLAY'],
        ENDURANCE_USER_DATA: join(folder, 'data'),
        UPDATE_RUN_FEED: url,
      })
      const cached = find(home, own.installer)
      const downloaded = cached !== null && sha512(cached) === sha512(join(release, own.installer)) ? cached : null
      const found = scenario.expect(events, { installer: own.installer, downloaded })
      console.log(`${found.length === 0 ? 'ok    ' : 'FAILED'} ${scenario.name}`)
      for (const event of events) console.log(`         ${JSON.stringify(event)}`)
      for (const problem of found) console.log(`         - ${problem}`)
      if (found.length > 0) {
        failures++
        console.log(output)
      }
    } finally {
      server.close()
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`::error::${failures} of ${scenarios.length} steps of the update run failed.`)
  process.exit(1)
}
console.log(`\nThe update run is done: ${scenarios.length} steps, none failed.`)
