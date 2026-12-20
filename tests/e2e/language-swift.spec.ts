// The Swift server (IDE-45): sourcekit-lsp of the installed Xcode in a project that has a
// Package.swift. The real server runs, so the whole file is skipped on a machine without Xcode.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, test, type Endurance } from './harness'
import {
  code,
  descendants,
  errorsUnderlined,
  goTo,
  openFile,
  serverNotice,
  servers,
  xcodeInstalled,
} from './swift-support'

test.skip(!xcodeInstalled, 'Xcode (sourcekit-lsp) is not installed')

const fixture = resolve(__dirname, '../fixtures/swift-package')

/** A project with the package of `tests/fixtures/swift-package`, and these files in place of its own. */
async function packageProject(endurance: Endurance, replace: Record<string, string> = {}): Promise<string> {
  const [root = ''] = await endurance.openProjects('demo')
  cpSync(fixture, root, { recursive: true, filter: (source) => !source.includes('/.build') })
  for (const [file, content] of Object.entries(replace)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

test('shows a type error of the package, starts with the first Swift file and ends with the project', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await packageProject(endurance, {
    'notes.md': '# Notes\n',
    // A type error of a single file. (One that needs another file of the package, such as
    // `greeter.greet(name: 42)`, comes with an empty range: a point marker, no underline.)
    'Sources/Greeter/Welcome.swift':
      'public func welcome(_ name: String) -> String {\n  let count: Int = "x"\n  return name + String(count)\n}\n',
  })

  await openFile(page, root, 'notes.md')
  await expect(code(page, 'notes.md')).toBeVisible()
  expect(servers(endurance)).toHaveLength(0)

  await openFile(page, root, 'Sources/Greeter/Welcome.swift')

  await expect.poll(() => servers(endurance).length, { timeout: 30_000 }).toBe(1)
  await expect(errorsUnderlined(page, 'Welcome.swift')).toHaveCount(1, { timeout: 60_000 })
  await errorsUnderlined(page, 'Welcome.swift').hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText(
    "Cannot convert value of type 'String' to specified type 'Int'",
  )
  await expect(serverNotice(page)).toHaveCount(0)

  await page.getByTitle('demo schließen').click()
  await expect.poll(() => servers(endurance).length, { timeout: 15_000 }).toBe(0)
  expect(errors).toEqual([])
})

test('says the server is not available for a Swift file in a project with neither a package nor an Xcode project', async ({
  endurance,
}) => {
  const { page } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(join(root, 'main.swift'), 'print("Hello")\n')

  await openFile(page, root, 'main.swift')

  await expect(code(page, 'main.swift')).toBeVisible()
  await expect(serverNotice(page)).toContainText('Swift-Server nicht verfügbar', { timeout: 15_000 })
  expect(servers(endurance)).toHaveLength(0)
})

test('goes to a definition in another file of the package with ⌘B', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await packageProject(endurance)
  await openFile(page, root, 'Sources/Greeter/Welcome.swift')
  await expect(code(page, 'Welcome.swift')).toBeVisible()
  await goTo(page, root, 'Sources/Greeter/Welcome.swift', 3, 20)

  // The server answers once it has read the package: the first tries may be empty.
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+b')
    await expect(code(page, 'Greeter.swift')).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 60_000 })

  await expect(page.getByTestId('cursor-position')).toHaveText('Zeile 10, Spalte 15')
  expect(errors).toEqual([])
})

/**
 * Waits until sourcekit-lsp has no compiler running for its index, for three seconds in a row.
 * A file that changes before that is read by the build itself, and the test would not show
 * whether the server was told.
 */
async function waitForIndex(endurance: Endurance): Promise<void> {
  let idleSince = 0
  await expect
    .poll(
      () => {
        const [server] = servers(endurance)
        if (!server || descendants(server.pid).length > 0) idleSince = 0
        else idleSince ||= Date.now()
        return idleSince > 0 && Date.now() - idleSince >= 3000
      },
      { timeout: 90_000, intervals: [500] },
    )
    .toBe(true)
}

test('learns of a change to a file that is not open, and shows the error it causes', async ({ endurance }) => {
  const { page, errors } = endurance
  // The first error says that the server has analysed the file; the change is made after its index.
  const root = await packageProject(endurance, {
    'Sources/Greeter/Welcome.swift': [
      'public func welcome(_ name: String) -> String {',
      '  let greeter = Greeter()',
      '  let count: Int = "x"',
      '  return greeter.greet(name: name) + String(count)',
      '}',
      '',
    ].join('\n'),
  })
  await openFile(page, root, 'Sources/Greeter/Welcome.swift')
  await expect(errorsUnderlined(page, 'Welcome.swift')).toHaveCount(1, { timeout: 60_000 })
  await waitForIndex(endurance)

  const greeter = join(root, 'Sources/Greeter/Greeter.swift')
  writeFileSync(greeter, readFileSync(greeter, 'utf8').replace('func greet(name', 'func greetAll(name'))

  await expect(errorsUnderlined(page, 'Welcome.swift')).toHaveCount(2, { timeout: 60_000 })
  expect(errors).toEqual([])
})

test.describe('without a usable Xcode', () => {
  // `DEVELOPER_DIR` replaces the selected Xcode, so `xcrun` cannot find the program.
  test.use({ launchVariables: { DEVELOPER_DIR: '/nonexistent/Developer' } })

  test('fails the start of the Swift server, says so, and leaves the other servers alone', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await packageProject(endurance, { 'src/a.ts': 'export const a = 1\n' })

    await openFile(page, root, 'Sources/Greeter/Welcome.swift')

    await expect(code(page, 'Welcome.swift')).toBeVisible()
    await expect(serverNotice(page)).toContainText('Swift-Server nicht verfügbar', { timeout: 15_000 })
    expect(servers(endurance)).toHaveLength(0)

    // The app and the other servers go on.
    await openFile(page, root, 'src/a.ts')
    await expect(code(page, 'a.ts')).toBeVisible()
    await expect(serverNotice(page)).toHaveCount(0)
  })
})
