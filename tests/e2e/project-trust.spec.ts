// Project trust (IDE-130): a folder that the user does not trust runs nothing of what it names.
// The prepared folder names a Python interpreter in `.vscode/settings.json` and a plugin in the
// `vueCompilerOptions` of its tsconfig. Each is a program that only writes a marker file in the
// test's own folder. Without trust, no server starts and no marker appears; once the user trusts
// the folder, the servers start without a reload, which proves that the markers can appear at all.
import type { Locator, Page } from '@playwright/test'
import { chmodSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { writeVueProject } from '../vue-project'
import { expect, test, type Endurance } from './harness'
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

// IDE-132: sourcekit-lsp starts what a `buildServer.json` in the package names. The folder is
// trusted (the harness says yes to the question), and still the program of a file that is not
// the user's own xcode-build-server is not started.
test.describe('a build server that the project names', () => {
  test.skip(!xcodeInstalled, 'Xcode (sourcekit-lsp) is not installed')

  test('is not started, also in a folder that is trusted', async ({ endurance }) => {
    const { page, errors } = endurance
    const marker = join(endurance.tempDir, 'build-server-marker')
    const [root = ''] = await endurance.openProjects('demo')
    cpSync(resolve(__dirname, '../fixtures/swift-package'), root, {
      recursive: true,
      filter: (source) => !source.includes('/.build'),
    })
    mkdirSync(join(root, 'tools'))
    const program = join(root, 'tools', 'bsp')
    writeFileSync(program, `#!/bin/sh\necho ran > '${marker}'\nexit 1\n`)
    chmodSync(program, 0o755)
    writeFileSync(
      join(root, 'buildServer.json'),
      JSON.stringify({ name: 'project', version: '0.1', bspVersion: '2.0.0', languages: ['swift'], argv: [program] }),
    )

    await openFile(page, root, 'Sources/Greeter/Welcome.swift')

    await expect(code(page, 'Welcome.swift')).toBeVisible()
    await expect(serverNotice(page)).toContainText('buildServer.json', { timeout: 30_000 })
    await page.waitForTimeout(3000)
    expect(existsSync(marker), 'the program of the project ran').toBe(false)
    expect(servers(endurance)).toHaveLength(0)
    expect(errors).toEqual([])
  })
})
