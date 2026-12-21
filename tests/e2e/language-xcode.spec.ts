// The Swift server for an Xcode project (IDE-47): sourcekit-lsp with xcode-build-server, in an
// app that is an `.xcodeproj` and not a package. The real programs run, and a real `xcodebuild`
// of a generated copy of `tests/fixtures/xcode-app` (XcodeGen) makes the build that the flags
// come from. The first test needs only Xcode; the others are skipped without xcode-build-server
// (`brew install xcode-build-server`) or XcodeGen. Nothing is built for a simulator that boots:
// the destination is the iOS Simulator SDK.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { expect, test, type Endurance } from './harness'
import {
  code,
  errorsUnderlined,
  goTo,
  openFile,
  serverNotice,
  servers,
  xcodeInstalled,
} from './swift-support'

test.skip(!xcodeInstalled, 'Xcode (sourcekit-lsp) is not installed')

const fixture = resolve(__dirname, '../fixtures/xcode-app')

/** The first executable of this name in the PATH of the test run or where Homebrew puts it. */
function find(name: string): string | undefined {
  const folders = [...(process.env.PATH ?? '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin']
  return folders.map((folder) => join(folder, name)).find((file) => existsSync(file))
}

const buildServerTool = find('xcode-build-server')
const xcodegen = find('xcodegen')

/** A project with the Xcode app of `tests/fixtures/xcode-app` in `ios` (one level below the project). */
async function xcodeProject(endurance: Endurance): Promise<{ root: string; ios: string }> {
  const [root = ''] = await endurance.openProjects('demo')
  const ios = join(root, 'ios')
  cpSync(fixture, ios, { recursive: true })
  if (xcodegen) execFileSync(xcodegen, ['generate', '--quiet'], { cwd: ios })
  return { root, ios }
}

/** What a build of the scheme writes into DerivedData; deleted after the test. */
const build = (ios: string): void => {
  execFileSync(
    '/usr/bin/xcodebuild',
    ['-project', 'Probe.xcodeproj', '-scheme', 'ProbeApp', '-destination', 'generic/platform=iOS Simulator', 'build'],
    { cwd: ios, stdio: 'pipe', timeout: 180_000 },
  )
}

/** DerivedData of the project, as buildServer.json names it; only a folder of Xcode's is removed. */
function removeBuild(ios: string): void {
  try {
    const { build_root: root } = JSON.parse(readFileSync(join(ios, 'buildServer.json'), 'utf8')) as {
      build_root?: string
    }
    if (root?.startsWith(join(homedir(), 'Library/Developer/Xcode/DerivedData/Probe-'))) {
      rmSync(root, { recursive: true, force: true })
    }
  } catch {
    // No buildServer.json, so no build.
  }
}

const noBuild = 'Kein Build gefunden: einmal in Xcode oder mit xcodebuild bauen'
const app = 'ios/Sources/ProbeApp'

test.describe('without xcode-build-server', () => {
  // The app asks a login shell for its PATH, which adds /usr/local/bin even in a test.
  test.skip(
    buildServerTool !== undefined && ['/usr/local/bin', '/usr/bin', '/bin'].includes(dirname(buildServerTool)),
    'xcode-build-server is in the system PATH',
  )
  test.use({ launchVariables: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } })

  test('says how to install it when an Xcode project cannot be prepared, and starts no server', async ({
    endurance,
  }) => {
    const { page } = endurance
    const [root = ''] = await endurance.openProjects('demo')
    mkdirSync(join(root, 'App.xcodeproj'))
    writeFileSync(join(root, 'App.xcodeproj', 'project.pbxproj'), '// !$*UTF8*$!\n')
    writeFileSync(join(root, 'main.swift'), 'print("Hello")\n')

    await openFile(page, root, 'main.swift')

    await expect(code(page, 'main.swift')).toBeVisible()
    await expect(serverNotice(page)).toContainText('Swift-Server nicht verfügbar: xcode-build-server fehlt', {
      timeout: 30_000,
    })
    await expect(serverNotice(page)).toContainText('brew install xcode-build-server')
    expect(servers(endurance)).toHaveLength(0)
    expect(existsSync(join(root, 'buildServer.json'))).toBe(false)
  })

  test('shortens a long server notice in a narrow window, and nothing else beside it (IDE-157)', async ({
    endurance,
  }) => {
    const { app: electron, page } = endurance
    const [root = ''] = await endurance.openProjects('demo')
    mkdirSync(join(root, 'App.xcodeproj'))
    writeFileSync(join(root, 'App.xcodeproj', 'project.pbxproj'), '// !$*UTF8*$!\n')
    writeFileSync(join(root, 'main.swift'), 'print("Hello")\n')
    await electron.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(960, 600)
    })
    await openFile(page, root, 'main.swift')
    await expect(serverNotice(page)).toContainText('brew install xcode-build-server', { timeout: 30_000 })

    const bar = page.getByTestId('area-status-bar')
    await expect.poll(async () => (await bar.boundingBox())?.width).toBe(960)
    const measured = await bar.evaluate((element) => {
      const box = (selector: string): { left: number; right: number; cut: boolean } => {
        const found = element.querySelector<HTMLElement>(selector)
        if (!found) throw new Error(`Not in the status bar: ${selector}`)
        const { left, right } = found.getBoundingClientRect()
        return { left, right, cut: found.scrollWidth > found.clientWidth + 1 }
      }
      const start = box('.status-start')
      return {
        edge: element.getBoundingClientRect().right,
        startWidth: start.right - start.left,
        notice: box('[data-testid="language-server"] .text'),
        cursor: box('[data-testid="cursor-position"]'),
        language: box('[data-testid="file-language"]'),
        usage: box('[data-testid="usage"]'),
      }
    })

    expect(measured.usage.right).toBeLessThanOrEqual(measured.edge)
    expect(measured.notice.cut).toBe(true)
    expect(measured.cursor.right).toBeLessThanOrEqual(measured.language.left)
    expect(measured.language.right).toBeLessThanOrEqual(measured.usage.left)
    // The left group (branch, changes, sync) keeps a good part of the bar.
    expect(measured.startWidth).toBeGreaterThan(300)
    // The whole text is one click away.
    await expect(serverNotice(page).getByRole('button', { name: 'Ganzen Text zeigen' })).toBeInViewport({ ratio: 1 })
  })
})

test.describe('with xcode-build-server and a build', () => {
  test.skip(!buildServerTool || !xcodegen, 'xcode-build-server or xcodegen is not installed')
  // The app asks a login shell for its PATH: the folder of the tool is added there.
  test.use({ zshrc: `export PATH="${dirname(buildServerTool ?? '')}:$PATH"\n` })

  // Xcode writes the paths of files below /var as /var/..., not as /private/var/... (what the
  // app has as the folder of the project), and the editor takes a definition at the first for
  // a file outside of the project. A project under the home folder has no such link in its path.
  const tempBase = join(homedir(), 'Library', 'Caches', 'Endurance-E2E')
  let tmpdirBefore: string | undefined
  test.beforeAll(() => {
    mkdirSync(tempBase, { recursive: true })
    tmpdirBefore = process.env.TMPDIR
    process.env.TMPDIR = tempBase
  })
  test.afterAll(() => {
    if (tmpdirBefore === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = tmpdirBefore
    // What sourcekit-lsp left in its temporary folder.
    rmSync(tempBase, { recursive: true, force: true })
  })

  test('writes buildServer.json beside the project, says there is no build, notices the build and starts again; then diagnostics and ⌘B across targets work', async ({
    endurance,
  }) => {
    test.setTimeout(300_000)
    const { page, errors } = endurance
    const { root, ios } = await xcodeProject(endurance)
    execFileSync('/usr/bin/git', ['init', '--quiet'], { cwd: root })
    try {
      await openFile(page, root, `${app}/ContentView.swift`)

      // Without a build the flags are missing: the user is told what to do.
      await expect(serverNotice(page)).toContainText(noBuild, { timeout: 60_000 })
      await expect.poll(() => servers(endurance).length).toBe(1)
      const configured = JSON.parse(readFileSync(join(ios, 'buildServer.json'), 'utf8')) as {
        kind: string
        scheme?: string
      }
      expect(configured.kind).toBe('xcode')
      expect(configured.scheme).toBe('ProbeApp')
      // The file has this machine's paths in it: it is kept out of git, the .gitignore is not touched.
      const status = execFileSync('/usr/bin/git', ['status', '--porcelain', '-uall'], { cwd: root, encoding: 'utf8' })
      expect(status).toContain('ios/project.yml')
      expect(status).not.toContain('buildServer.json')
      expect(existsSync(join(root, '.gitignore'))).toBe(false)
      const firstServer = servers(endurance)[0]?.pid

      // A build in the terminal: the server is started again by itself, and the notice goes.
      build(ios)
      const built = Date.now()
      await expect(serverNotice(page)).toHaveCount(0, { timeout: 30_000 })
      console.log(`restart after the build: notice gone ${Date.now() - built} ms after xcodebuild ended`)
      await expect.poll(() => servers(endurance).map(({ pid }) => pid)).not.toContain(firstServer)
      expect(servers(endurance)).toHaveLength(1)

      // A file with errors, one of them in another target (`doesNotExist` is not in ProbeKit).
      writeFileSync(
        join(ios, 'Sources/ProbeApp', 'Use.swift'),
        [
          'import ProbeKit',
          '',
          'struct Use {',
          '  let a: Int = "not a number"',
          '  let b = Greeter(name: "x").doesNotExist()',
          '}',
          '',
        ].join('\n'),
      )
      await openFile(page, root, `${app}/Use.swift`)
      await expect(errorsUnderlined(page, 'Use.swift')).toHaveCount(2, { timeout: 60_000 })
      await errorsUnderlined(page, 'Use.swift').last().hover()
      await expect(page.locator('.cm-tooltip-lint')).toContainText("has no member 'doesNotExist'")

      // ⌘B on `greet` in `Text(greeter.greet())` goes to its file in the other target. (On the
      // type `Greeter` the server names two places, the type and its init: a list, not a jump.)
      await openFile(page, root, `${app}/ContentView.swift`)
      await expect(code(page, 'ContentView.swift')).toBeVisible()
      await goTo(page, root, `${app}/ContentView.swift`, 10, 26)
      await expect(async () => {
        await page.keyboard.press('ControlOrMeta+b')
        await expect(code(page, 'Greeter.swift')).toBeVisible({ timeout: 1000 })
      }).toPass({ timeout: 60_000 })
      await expect(page.getByTestId('cursor-position')).toHaveText('Zeile 11, Spalte 17')

      // A member that is new in the other target is not known before a build, and is after it,
      // without the user doing anything in the app.
      writeFileSync(
        join(ios, 'Sources/ProbeKit/Greeter.swift'),
        readFileSync(join(ios, 'Sources/ProbeKit/Greeter.swift'), 'utf8').replace(
          '    public func greet()',
          '    public func shout() -> String {\n        greet().uppercased()\n    }\n\n    public func greet()',
        ),
      )
      writeFileSync(
        join(ios, 'Sources/ProbeApp', 'Use.swift'),
        'import ProbeKit\n\nstruct Use {\n  let shouted = Greeter(name: "x").shout()\n}\n',
      )
      execFileSync(xcodegen ?? '', ['generate', '--quiet'], { cwd: ios })
      await openFile(page, root, `${app}/Use.swift`)
      await expect(errorsUnderlined(page, 'Use.swift')).toHaveCount(1, { timeout: 60_000 })
      await errorsUnderlined(page, 'Use.swift').hover()
      await expect(page.locator('.cm-tooltip-lint')).toContainText("has no member 'shout'")

      build(ios)
      const rebuilt = Date.now()
      await expect(errorsUnderlined(page, 'Use.swift')).toHaveCount(0, { timeout: 60_000 })
      console.log(`restart after the second build: error gone ${Date.now() - rebuilt} ms after xcodebuild ended`)
      expect(servers(endurance)).toHaveLength(1)
      await expect(serverNotice(page)).toHaveCount(0)
      expect(errors).toEqual([])

      await page.getByTitle('demo schließen').click()
      await expect.poll(() => servers(endurance).length, { timeout: 15_000 }).toBe(0)
    } finally {
      removeBuild(ios)
    }
  })

  test('uses a buildServer.json that is there unchanged', async ({ endurance }) => {
    test.setTimeout(120_000)
    const { page } = endurance
    const { root, ios } = await xcodeProject(endurance)
    execFileSync(buildServerTool ?? '', ['config', '-project', 'Probe.xcodeproj', '-scheme', 'ProbeKit'], {
      cwd: ios,
      stdio: 'pipe',
    })
    const before = readFileSync(join(ios, 'buildServer.json'), 'utf8')
    try {
      await openFile(page, root, `${app}/ContentView.swift`)

      await expect(serverNotice(page)).toContainText(noBuild, { timeout: 60_000 })
      expect(readFileSync(join(ios, 'buildServer.json'), 'utf8')).toBe(before)
    } finally {
      removeBuild(ios)
    }
  })
})
