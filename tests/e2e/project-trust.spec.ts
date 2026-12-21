// Project trust (IDE-130): a folder that the user does not trust runs nothing of what it names.
// The prepared folder names a Python interpreter in `.vscode/settings.json` and a plugin in the
// `vueCompilerOptions` of its tsconfig. Each is a program that only writes a marker file in the
// test's own folder. Without trust, no server starts and no marker appears; once the user trusts
// the folder, the servers start without a reload, which proves that the markers can appear at all.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { writeVueProject } from '../vue-project'
import { expect, launchApp, test, type Endurance } from './harness'
import { code, serverNotice, servers, xcodeInstalled } from './swift-support'
import { descendants, openFile } from './vue-support'

test.skip(process.platform === 'win32', 'the markers are shell scripts')

// Two servers start in the second half, and a cold tsserver with the Vue plugin takes a while.
test.describe.configure({ timeout: 180_000 })

const serverPrograms = ['langserver.index.js', 'vtsls.js', 'vue-language-server.js']

const startedServers = (endurance: Endurance): string[] =>
  descendants(endurance.app.process().pid ?? 0)
    .filter(({ command }) => serverPrograms.some((program) => command.includes(program)))
    .map(({ command }) => command)

/** What the prepared folder would run, and where it leaves the proof that it did. */
interface Markers {
  python: string
  vuePlugin: string
}

function prepare(endurance: Endurance): { root: string; markers: Markers } {
  const markerFolder = join(endurance.tempDir, 'markers')
  mkdirSync(markerFolder)
  const markers: Markers = {
    python: join(markerFolder, 'python-interpreter'),
    vuePlugin: join(markerFolder, 'vue-plugin'),
  }
  const root = endurance.createFolder('prepared')

  // The interpreter that `.vscode/settings.json` names. pyright runs it to learn the search paths.
  mkdirSync(join(root, 'tools'))
  const interpreter = join(root, 'tools', 'python')
  writeFileSync(interpreter, `#!/bin/sh\necho ran > '${markers.python}'\nexit 1\n`)
  chmodSync(interpreter, 0o755)
  mkdirSync(join(root, '.vscode'))
  writeFileSync(
    join(root, '.vscode', 'settings.json'),
    JSON.stringify({ 'python.defaultInterpreterPath': '${workspaceFolder}/tools/python' }),
  )
  writeFileSync(join(root, 'app.py'), 'value: int = "text"\n')

  // The plugin that the Vue tooling `require`s from the tsconfig.
  writeVueProject(root, {
    'tsconfig.json': JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, types: [], lib: ['ESNext', 'DOM'] },
      include: ['src/**/*.ts', 'src/**/*.vue'],
      vueCompilerOptions: { plugins: ['./tools/vue-plugin.cjs'] },
    }),
  })
  writeFileSync(
    join(root, 'tools', 'vue-plugin.cjs'),
    `require('node:fs').writeFileSync('${markers.vuePlugin}', 'ran')\nmodule.exports = () => ({ version: 2 })\n`,
  )
  return { root, markers }
}

const restricted = (page: Page): Locator => page.getByTestId('project-restricted')

test('a folder that is not trusted starts no server and runs nothing it names, until it is trusted', async ({
  endurance,
}) => {
  const { page, errors, chooseInDialog } = endurance
  const { root, markers } = prepare(endurance)
  await endurance.trustFolders(false)
  await chooseInDialog([root])

  await page.getByRole('button', { name: 'Ordner öffnen …' }).click()
  await expect(page.getByRole('tab', { name: 'prepared', exact: true })).toBeVisible()
  // Each file comes to the front once, which is what starts the server of its language.
  await openFile(page, root, 'src/App.vue')
  await expect(page.getByRole('textbox', { name: 'App.vue', exact: true })).toBeVisible()
  await openFile(page, root, 'app.py')
  await expect(page.getByRole('textbox', { name: 'app.py', exact: true })).toBeVisible()

  // The editors are there; give a server that would start time to do it.
  await page.waitForTimeout(5000)
  expect(existsSync(markers.python), 'the interpreter of the folder ran').toBe(false)
  expect(existsSync(markers.vuePlugin), 'the plugin of the folder ran').toBe(false)
  expect(startedServers(endurance)).toEqual([])
  // The user was asked once, and the question named the folder.
  expect(await endurance.trustQuestions()).toEqual([expect.stringContaining(root)])
  await expect(restricted(page)).toBeVisible()
  await expect(restricted(page)).toContainText('Eingeschränkt')

  // The button only asks; the user's yes in the native question is what trusts the folder.
  await endurance.trustFolders(true)
  await page.getByRole('button', { name: 'Dem Ordner „prepared“ vertrauen' }).click()

  await expect(restricted(page)).toHaveCount(0)
  // The file in front connects by itself; a file in the background does when it comes to the front.
  await expect.poll(() => existsSync(markers.python), { timeout: 90_000 }).toBe(true)
  await openFile(page, root, 'src/App.vue')
  await expect.poll(() => existsSync(markers.vuePlugin), { timeout: 90_000 }).toBe(true)
  expect(errors).toEqual([])
})

/** The runs that a test started itself; closed after it, whatever happened. */
const started: ElectronApplication[] = []
test.afterEach(async () => {
  for (const app of started.splice(0)) await app.close().catch(() => undefined)
})

test('a folder that the user refused is restored restricted at the next start, without a question', async ({
  endurance,
}) => {
  const { page, chooseInDialog, app } = endurance
  const { root, markers } = prepare(endurance)
  await endurance.trustFolders(false)
  await chooseInDialog([root])
  await page.getByRole('button', { name: 'Ordner öffnen …' }).click()
  await expect(page.getByRole('tab', { name: 'prepared', exact: true })).toBeVisible()
  await openFile(page, root, 'app.py')
  await expect(page.getByRole('textbox', { name: 'app.py', exact: true })).toBeVisible()
  expect(await endurance.trustQuestions()).toHaveLength(1)
  await expect(restricted(page)).toBeVisible()

  // The next start says yes to every question, so that a question would show as a trusted folder.
  await app.close()
  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(second.app)

  await expect(second.page.getByRole('tab', { name: 'prepared', exact: true })).toBeVisible()
  await expect(second.page.getByRole('textbox', { name: 'app.py', exact: true })).toBeVisible()
  await expect(restricted(second.page)).toBeVisible()
  await second.page.waitForTimeout(5000)
  expect(await second.app.evaluate(() => globalThis.trustStub.asked), 'a question at the start').toEqual([])
  expect(existsSync(markers.python), 'the interpreter of the folder ran').toBe(false)
  expect(
    descendants(second.app.process().pid ?? 0).filter(({ command }) =>
      serverPrograms.some((program) => command.includes(program)),
    ),
  ).toEqual([])
})

test.describe('a copy that the app opens', () => {
  const isolatedGit = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  test.use({ launchVariables: isolatedGit })

  /** A repository with a second worktree, which a stranger made: it can be opened as a project. */
  function repositoryWithCopy(endurance: Endurance, name: string): string {
    const folder = endurance.createFolder(name)
    const git = (...args: string[]): void => {
      execFileSync('git', args, {
        cwd: folder,
        stdio: 'pipe',
        env: {
          ...process.env,
          ...isolatedGit,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.invalid',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.invalid',
        },
      })
    }
    git('init', '--quiet', '--initial-branch=main')
    writeFileSync(join(folder, 'readme.md'), 'Wetter\n')
    git('add', '--all')
    git('commit', '--quiet', '-m', 'one')
    git('worktree', 'add', '--quiet', join(endurance.tempDir, 'copies', `${name}-copy`), '-b', `copy/${name}`)
    return folder
  }

  async function openCopy(page: Page, name: string): Promise<void> {
    await page.getByTestId('toggle-worktrees').click()
    const window = page.getByTestId('worktrees-window')
    await window.getByTestId('worktree-row').filter({ hasText: `${name}-copy` }).click()
    await window.getByTestId('worktree-open').click()
    await expect(page.getByRole('tab', { name: `${name}-copy`, exact: true })).toBeVisible()
    // The window belongs to the button, not to a project: while the list of the project that was
    // just opened loads, it is gone for a moment and then comes back. Close it until the
    // button says it stays closed.
    const toggle = page.getByTestId('toggle-worktrees')
    await expect(async () => {
      if ((await window.count()) > 0) await page.keyboard.press('Escape')
      await expect(toggle).toHaveAttribute('aria-pressed', 'false', { timeout: 500 })
    }).toPass({ timeout: 10_000 })
  }

  test('is trusted when it comes from a trusted project, and is not when it comes from a restricted one', async ({
    endurance,
  }) => {
    const { page, chooseInDialog } = endurance
    const open = page
      .getByRole('button', { name: 'Ordner öffnen …' })
      .or(page.getByRole('button', { name: 'Weiteres Projekt öffnen' }))
    const weather = repositoryWithCopy(endurance, 'weather')
    await chooseInDialog([weather])
    await open.click()
    await expect(page.getByRole('tab', { name: 'weather', exact: true })).toBeVisible()

    await openCopy(page, 'weather')

    // Trusted without a question of its own, and the hint does not show for it.
    await expect(restricted(page)).toHaveCount(0)
    expect(await endurance.trustQuestions()).toEqual([expect.stringContaining(weather)])

    await endurance.trustFolders(false)
    const cash = repositoryWithCopy(endurance, 'cash')
    await chooseInDialog([cash])
    await open.click()
    await expect(page.getByRole('tab', { name: 'cash', exact: true })).toBeVisible()
    await expect(restricted(page)).toBeVisible()

    await openCopy(page, 'cash')

    await expect(page.getByRole('tab', { name: 'cash-copy', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(restricted(page)).toBeVisible()
    // Only the two folders that the user opened were asked about.
    expect(await endurance.trustQuestions()).toEqual([
      expect.stringContaining(weather),
      expect.stringContaining(cash),
    ])
  })
})

// IDE-132: sourcekit-lsp starts what a `buildServer.json` in the package names. The folder is
// trusted (the harness says yes to the question), and still the program of a file that is not
// the user's own xcode-build-server is not started.
test.describe('a build server that the project names', () => {
  test.skip(!xcodeInstalled, 'Xcode (sourcekit-lsp) is not installed')

  // The user has an xcode-build-server (a stand-in that does nothing), so that the check for a
  // bare name has something to compare with.
  const toolFolder = mkdtempSync(join(tmpdir(), 'endurance-trust-tool-'))
  writeFileSync(join(toolFolder, 'xcode-build-server'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(toolFolder, 'xcode-build-server'), 0o755)
  test.afterAll(() => rmSync(toolFolder, { recursive: true, force: true }))
  test.use({ zshrc: `export PATH="${toolFolder}:$PATH"\n` })

  /** A package of the fixture in an open project, and a program that only leaves a marker. */
  async function prepared(endurance: Endurance): Promise<{
    root: string
    marker: string
    program(path: string): string
    buildServer(path: string, argv: string[]): void
  }> {
    const marker = join(endurance.tempDir, 'build-server-marker')
    const [root = ''] = await endurance.openProjects('demo')
    cpSync(resolve(__dirname, '../fixtures/swift-package'), root, {
      recursive: true,
      filter: (source) => !source.includes('/.build'),
    })
    return {
      root,
      marker,
      program(path) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), `#!/bin/sh\necho ran > '${marker}'\nexit 1\n`)
        chmodSync(join(root, path), 0o755)
        return join(root, path)
      },
      buildServer(path, argv) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(
          join(root, path),
          JSON.stringify({ name: 'project', version: '0.1', bspVersion: '2.0.0', languages: ['swift'], argv }),
        )
      },
    }
  }

  test('is not started, also in a folder that is trusted', async ({ endurance }) => {
    const { page, errors } = endurance
    const { root, marker, program, buildServer } = await prepared(endurance)
    buildServer('buildServer.json', [program('tools/bsp')])

    await openFile(page, root, 'Sources/Greeter/Welcome.swift')

    await expect(code(page, 'Welcome.swift')).toBeVisible()
    await expect(serverNotice(page)).toContainText('buildServer.json', { timeout: 30_000 })
    await page.waitForTimeout(3000)
    expect(existsSync(marker), 'the program of the project ran').toBe(false)
    expect(servers(endurance)).toHaveLength(0)
    expect(errors).toEqual([])
  })

  // sourcekit-lsp does not look a bare name up on the PATH but next to the file.
  test('is not started when it names xcode-build-server without a path, and the project has one of its own', async ({
    endurance,
  }) => {
    const { page } = endurance
    const { root, marker, program, buildServer } = await prepared(endurance)
    program('xcode-build-server')
    buildServer('buildServer.json', ['xcode-build-server'])

    await openFile(page, root, 'Sources/Greeter/Welcome.swift')

    await expect(code(page, 'Welcome.swift')).toBeVisible()
    await expect(serverNotice(page)).toContainText('buildServer.json', { timeout: 30_000 })
    await page.waitForTimeout(3000)
    expect(existsSync(marker), 'the program of the project ran').toBe(false)
    expect(servers(endurance)).toHaveLength(0)
  })

  // sourcekit-lsp opens a workspace for the folder of a file that has a build server file.
  test('is not started when it is in a folder below the package, as soon as a file of that folder is opened', async ({
    endurance,
  }) => {
    const { page } = endurance
    const { root, marker, program, buildServer } = await prepared(endurance)
    writeFileSync(join(root, 'Sources', 'Greeter', 'Extra.swift'), 'public let extra = 1\n')
    mkdirSync(join(root, 'Sub', 'Deeper'), { recursive: true })
    writeFileSync(join(root, 'Sub', 'Deeper', 'b.swift'), 'let b = 1\n')
    buildServer('Sub/buildServer.json', [program('tools/bsp')])

    // The package is clean: its own file opens, and the server runs.
    await openFile(page, root, 'Sources/Greeter/Welcome.swift')
    await expect.poll(() => servers(endurance).length, { timeout: 30_000 }).toBe(1)

    await openFile(page, root, 'Sub/Deeper/b.swift')

    await expect(serverNotice(page)).toContainText('buildServer.json', { timeout: 30_000 })
    await expect.poll(() => servers(endurance).length, { timeout: 15_000 }).toBe(0)
    await page.waitForTimeout(3000)
    expect(existsSync(marker), 'the program of the project ran').toBe(false)
  })

  test('is not started when it appears in the project folder after the server has started', async ({
    endurance,
  }) => {
    const { page } = endurance
    const { root, marker, program, buildServer } = await prepared(endurance)
    writeFileSync(join(root, 'Sources', 'Greeter', 'Wrong.swift'), 'let wrong: Int = "text"\n')
    await openFile(page, root, 'Sources/Greeter/Wrong.swift')
    // An answer, not only a process: the server reads the root while it starts, which takes a
    // while on a slow computer, and a file that comes before that is not one that came after.
    await expect(code(page, 'Wrong.swift').locator('.cm-lintRange-error')).toHaveCount(1, { timeout: 60_000 })
    expect(servers(endurance)).toHaveLength(1)

    buildServer('buildServer.json', [program('tools/bsp')])
    await openFile(page, root, 'Sources/Greeter/Greeter.swift')

    await expect(serverNotice(page)).toContainText('buildServer.json', { timeout: 30_000 })
    await expect.poll(() => servers(endurance).length, { timeout: 15_000 }).toBe(0)
    await page.waitForTimeout(3000)
    expect(existsSync(marker), 'the program of the project ran').toBe(false)
  })
})
