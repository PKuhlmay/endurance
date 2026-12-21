import type { ElectronApplication, Locator, Page } from '@playwright/test'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { showInFileManager } from './platform'

declare global {
  // In the main process of the app under test.
  var trashStub: { answer: number; questions: Electron.MessageBoxOptions[]; trashed: string[] }
}

/**
 * Replaces the Trash question and the Trash itself. No test shows a native dialog or puts
 * anything into the real Trash of this Mac: what is trashed moves into `bin`.
 */
async function stubTrash(app: ElectronApplication, bin: string): Promise<void> {
  mkdirSync(bin)
  await app.evaluate(({ dialog, shell }, folder) => {
    const fs = process.getBuiltinModule('node:fs')
    globalThis.trashStub = { answer: 0, questions: [], trashed: [] }
    dialog.showMessageBox = (async (...args: unknown[]) => {
      // The question about trusting a folder (IDE-130) is not one about the Trash.
      const trust = globalThis.trustStub.answer(args.at(-1) as Electron.MessageBoxOptions)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      globalThis.trashStub.questions.push(args.at(-1) as Electron.MessageBoxOptions)
      return { response: globalThis.trashStub.answer, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
    shell.trashItem = async (path) => {
      globalThis.trashStub.trashed.push(path)
      fs.renameSync(path, `${folder}/${globalThis.trashStub.trashed.length}`)
    }
  }, bin)
}

const confirm = 0
const cancel = 1
const answerWith = (app: ElectronApplication, answer: number): Promise<void> =>
  app.evaluate((_electron, value) => {
    globalThis.trashStub.answer = value
  }, answer)
const trashed = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => globalThis.trashStub.trashed)
const questions = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(() => globalThis.trashStub.questions)

/** The recursive watches that run in the main process. */
const watches = (app: ElectronApplication): Promise<number> =>
  app.evaluate(
    () => process.getActiveResourcesInfo().filter((name) => name === 'FSEventWrap').length,
  )

/** Opens a project folder with these files. A path that ends in "/" is an empty folder. */
async function openWith(endurance: Endurance, name: string, paths: string[]): Promise<string> {
  const root = endurance.createFolder(name)
  for (const path of paths) {
    const target = join(root, path)
    if (path.endsWith('/')) mkdirSync(target, { recursive: true })
    else {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, path)
    }
  }
  await endurance.openProjects(name)
  await expect(endurance.page.getByRole('tree')).toBeVisible()
  return root
}

const sample = [
  '.git/HEAD',
  'node_modules/vue/index.js',
  'src/composables/useForecast.ts',
  'src/main.ts',
  'tests/',
  'package.json',
]

const tree = (page: Page): Locator => page.getByRole('tree')
const row = (page: Page, name: string): Locator =>
  tree(page).getByRole('treeitem', { name, exact: true })
/** The visible rows, each indented by its level. */
const rows = (page: Page): Promise<string[]> =>
  tree(page)
    .getByRole('treeitem')
    .evaluateAll((items) =>
      items.map((item) => {
        const level = Number(item.getAttribute('aria-level'))
        const name = item.querySelector('[data-name]')?.textContent ?? '(Namensfeld)'
        return '  '.repeat(level - 1) + name
      }),
    )
const expectRows = (page: Page, expected: string[]): Promise<void> =>
  expect.poll(() => rows(page)).toEqual(expected)
const nameField = (page: Page): Locator => tree(page).getByRole('textbox')
const menu = (page: Page): Locator => page.getByRole('menu')
const menuItem = (page: Page, name: string): Locator =>
  menu(page).getByRole('menuitem', { name, exact: true })

/** What the editor was asked to show, read from its store: IDE-20 draws the editor. */
const editorState = (page: Page): Promise<{ openPaths: string[]; activePath: string | null }> =>
  page.evaluate(() => {
    interface Stores {
      _s: Map<string, { activeId?: string; stateOf?: (id: string) => unknown }>
    }
    const root = document.querySelector('#app') as Element & {
      __vue_app__: { config: { globalProperties: { $pinia: Stores } } }
    }
    const stores = root.__vue_app__.config.globalProperties.$pinia._s
    const id = stores.get('projects')?.activeId ?? ''
    const state = stores.get('editor')?.stateOf?.(id) as {
      openPaths: string[]
      activePath: string | null
    }
    return { openPaths: [...state.openPaths], activePath: state.activePath }
  })

test('shows the project folder and reads other folders only when expanded', async ({
  endurance,
}) => {
  const { page, errors } = endurance

  const root = await openWith(endurance, 'weather', sample)

  await expect(tree(page)).toHaveAccessibleName('Dateien von weather')
  await expectRows(page, ['node_modules', 'src', 'tests', 'package.json'])
  await expect(row(page, 'src')).toHaveAttribute('aria-expanded', 'false')
  await expect(row(page, 'package.json')).not.toHaveAttribute('aria-expanded')

  await row(page, 'src').click()

  await expect(row(page, 'src')).toHaveAttribute('aria-expanded', 'true')
  await expectRows(page, [
    'node_modules',
    'src',
    '  composables',
    '  main.ts',
    'tests',
    'package.json',
  ])
  const main = row(page, 'main.ts')
  await expect(main).toHaveAttribute('aria-level', '2')
  await expect(main).toHaveAttribute('aria-posinset', '2')
  await expect(main).toHaveAttribute('aria-setsize', '2')

  await main.click()

  await expect(main).toHaveAttribute('aria-selected', 'true')
  expect(await editorState(page)).toEqual({
    openPaths: [join(root, 'src/main.ts')],
    activePath: join(root, 'src/main.ts'),
  })

  await row(page, 'src').click()
  await expectRows(page, ['node_modules', 'src', 'tests', 'package.json'])
  expect(errors).toEqual([])
})

test('shows changes from outside without a reload', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await openWith(endurance, 'weather', ['src/lib/a.ts', 'package.json'])
  await row(page, 'src').click()
  await row(page, 'lib').click()
  await expectRows(page, ['src', '  lib', '    a.ts', 'package.json'])

  writeFileSync(join(root, 'src/lib/b.ts'), '')
  writeFileSync(join(root, 'README.md'), '')
  await expectRows(page, ['src', '  lib', '    a.ts', '    b.ts', 'package.json', 'README.md'])

  rmSync(join(root, 'README.md'))
  renameSync(join(root, 'src/lib/b.ts'), join(root, 'src/c.ts'))
  await expectRows(page, ['src', '  lib', '    a.ts', '  c.ts', 'package.json'])

  rmSync(join(root, 'src/lib'), { recursive: true })
  await expectRows(page, ['src', '  c.ts', 'package.json'])

  mkdirSync(join(root, 'src/lib'))
  await expectRows(page, ['src', '  lib', '  c.ts', 'package.json'])
  await expect(row(page, 'lib')).toHaveAttribute('aria-expanded', 'false')
  await row(page, 'lib').click()
  writeFileSync(join(root, 'src/lib/again.ts'), '')
  await expectRows(page, ['src', '  lib', '    again.ts', '  c.ts', 'package.json'])

  renameSync(join(root, 'src'), join(root, 'source'))
  await expectRows(page, ['source', 'package.json'])
  expect(errors).toEqual([])
})

test('says when the project folder is gone, and shows it again when it is back', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = await openWith(endurance, 'weather', ['src/main.ts'])
  await row(page, 'src').click()
  await expectRows(page, ['src', '  main.ts'])

  renameSync(root, `${root}-away`)

  await expect(page.getByTestId('area-files')).toContainText('Der Projektordner ist nicht erreichbar.')
  await expect(tree(page).getByRole('treeitem')).toHaveCount(0)

  renameSync(`${root}-away`, root)

  await expectRows(page, ['src', '  main.ts'])
})

test('keeps each project tree across tab switches, and watches only open projects', async ({
  endurance,
}) => {
  const { app, page } = endurance
  const before = await watches(app)
  const weather = await openWith(endurance, 'weather', ['src/main.ts'])
  await row(page, 'src').click()
  await row(page, 'main.ts').click()

  await openWith(endurance, 'cash', ['ledger.ts'])
  await expectRows(page, ['ledger.ts'])
  await expect.poll(() => watches(app)).toBeGreaterThan(before)
  const both = await watches(app)
  // A change while the project is in the back.
  writeFileSync(join(weather, 'src/later.ts'), '')

  await page.getByRole('tab', { name: 'weather', exact: true }).click()

  await expectRows(page, ['src', '  later.ts', '  main.ts'])
  await expect(row(page, 'main.ts')).toHaveAttribute('aria-selected', 'true')

  await page.getByTitle('weather schließen').click()
  await page.getByTitle('cash schließen').click()

  await expect(page.getByTestId('start-screen')).toBeVisible()
  await expect.poll(() => watches(app)).toBeLessThan(both)
  await expect.poll(() => watches(app)).toBe(before)
})

test('stops watching when the app quits with projects open', async ({ endurance }) => {
  const { app, tempDir } = endurance
  const before = await watches(app)
  await openWith(endurance, 'weather', ['a.ts'])
  await openWith(endurance, 'cash', ['b.ts'])
  await expectRows(endurance.page, ['b.ts'])
  await expect.poll(() => watches(app)).toBeGreaterThan(before)
  const report = join(tempDir, 'watches-after-quit')
  // Runs after the listeners of the app, which were added first. A stopped watch leaves the
  // list of active resources a moment later, so the count is taken in the next turn. The app
  // asks to quit a second time once the shells of the projects have ended.
  await app.evaluate(({ app: electronApp }, file) => {
    let counting = false
    electronApp.on('will-quit', (event) => {
      event.preventDefault()
      if (counting) return
      counting = true
      setTimeout(() => {
        const count = process.getActiveResourcesInfo().filter((name) => name === 'FSEventWrap')
        process.getBuiltinModule('node:fs').writeFileSync(file, String(count.length))
        electronApp.exit(0)
      }, 100)
    })
  }, report)

  const closed = app.waitForEvent('close')
  await app.evaluate(({ app: electronApp }) => {
    setTimeout(() => electronApp.quit(), 0)
  })
  await closed

  expect(Number(readFileSync(report, 'utf8'))).toBe(before)
})

test('is operated with the keyboard', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await openWith(endurance, 'weather', ['src/main.ts', 'tests/', 'package.json'])
  const focused = (name: string): Promise<void> => expect(row(page, name)).toBeFocused()

  // The tree is one stop in the tab order.
  await expect(tree(page).locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1)
  await row(page, 'src').focus()

  await page.keyboard.press('ArrowDown')
  await focused('tests')
  await page.keyboard.press('ArrowUp')
  await focused('src')
  await page.keyboard.press('ArrowRight')
  await expectRows(page, ['src', '  main.ts', 'tests', 'package.json'])
  await focused('src')
  await page.keyboard.press('ArrowRight')
  await focused('main.ts')
  await page.keyboard.press('ArrowLeft')
  await focused('src')
  await page.keyboard.press('ArrowLeft')
  await expectRows(page, ['src', 'tests', 'package.json'])
  await page.keyboard.press('End')
  await focused('package.json')
  await page.keyboard.press('Home')
  await focused('src')
  await page.keyboard.press('Enter')
  await expect(row(page, 'src')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')

  expect((await editorState(page)).activePath).toBe(join(root, 'src/main.ts'))
  await expect(tree(page).locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1)
  await expect(row(page, 'main.ts')).toHaveAttribute('tabindex', '0')

  // When the focused row goes from outside, the focus stays in the tree.
  rmSync(join(root, 'src/main.ts'))
  await focused('src')
  expect(errors).toEqual([])
})

test('offers the actions in a context menu, also from the keyboard', async ({ endurance }) => {
  const { page, errors } = endurance
  await openWith(endurance, 'weather', ['src/main.ts', 'package.json'])

  await row(page, 'package.json').click({ button: 'right' })

  await expect(menu(page)).toHaveAccessibleName('Aktionen für package.json')
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'Öffnen',
    /Neue Datei/,
    /Neuer Ordner/,
    new RegExp(showInFileManager),
    /Pfad kopieren/,
    /Absoluten Pfad kopieren/,
    /Umbenennen/,
    /Zu \.gitignore hinzufügen/,
    /In den Papierkorb legen/,
  ])
  // The groups are told apart by lines: open, new, where it is, what changes it, the Trash.
  await expect(menu(page).getByRole('separator')).toHaveCount(4)
  await expect(menuItem(page, 'Öffnen')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menuItem(page, 'Neue Datei')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(menuItem(page, 'In den Papierkorb legen')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(row(page, 'package.json')).toBeFocused()

  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  await page.getByTestId('area-editor').click()
  await expect(menu(page)).toHaveCount(0)

  // Below the last row: the project folder itself, which cannot be renamed or deleted.
  const box = await tree(page).boundingBox()
  await tree(page).click({ button: 'right', position: { x: 20, y: (box?.height ?? 0) - 5 } })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    /Neue Datei/,
    /Neuer Ordner/,
    new RegExp(showInFileManager),
    /Absoluten Pfad kopieren/,
  ])
  await menuItem(page, 'Neuer Ordner').press('Enter')
  await expect(nameField(page)).toBeFocused()
  expect(errors).toEqual([])
})

test('shows a file, a folder and the project folder in the Finder from the context menu', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openWith(endurance, 'weather', ['src/main.ts', 'package.json'])

  // A test run does not open a real Finder window; the menu closes and nothing is reported.
  for (const name of ['package.json', 'src']) {
    await row(page, name).click({ button: 'right' })
    await menuItem(page, showInFileManager).click()
    await expect(menu(page)).toHaveCount(0)
    await expect(row(page, name)).toBeFocused()
  }
  const box = await tree(page).boundingBox()
  await tree(page).click({ button: 'right', position: { x: 20, y: (box?.height ?? 0) - 5 } })
  await menuItem(page, showInFileManager).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(page.locator('[data-notice]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('creates files and folders, and never replaces one', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await openWith(endurance, 'weather', ['src/main.ts', 'package.json'])

  await row(page, 'src').click({ button: 'right' })
  await menuItem(page, 'Neue Datei').click()
  await expect(nameField(page)).toHaveAccessibleName('Name der neuen Datei')
  await expect(nameField(page)).toBeFocused()
  await nameField(page).fill('main.ts')
  await nameField(page).press('Enter')

  await expect(page.getByTestId('name-error')).toHaveText('„main.ts“ gibt es schon.')
  // Said once, by the announcer; the span itself has no role.
  await expect(page.getByTestId('live-assertive')).toHaveText('„main.ts“ gibt es schon.')
  await expect(page.getByTestId('name-error')).not.toHaveAttribute('role', /./)
  expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toBe('src/main.ts')

  // What changes outside leaves the typed name alone.
  await nameField(page).fill('units.ts')
  writeFileSync(join(root, 'src/aaa.ts'), '')
  await expect(row(page, 'aaa.ts')).toBeVisible()
  await expect(nameField(page)).toHaveValue('units.ts')
  await expect(nameField(page)).toBeFocused()
  await nameField(page).press('Enter')

  await expect(row(page, 'units.ts')).toBeFocused()
  expect(readFileSync(join(root, 'src/units.ts'), 'utf8')).toBe('')
  expect((await editorState(page)).activePath).toBe(join(root, 'src/units.ts'))

  // The buttons in the header create next to the selected file.
  await page.getByRole('button', { name: 'Neuer Ordner' }).click()
  await expect(nameField(page)).toHaveAccessibleName('Name des neuen Ordners')
  await nameField(page).fill('helpers')
  await nameField(page).press('Enter')
  await expect(row(page, 'helpers')).toBeFocused()
  expect(existsSync(join(root, 'src/helpers'))).toBe(true)

  await page.getByRole('button', { name: 'Neue Datei' }).click()
  await nameField(page).fill('given-up.ts')
  await nameField(page).press('Escape')
  await expect(nameField(page)).toHaveCount(0)
  await expect(row(page, 'helpers')).toBeFocused()

  // Leaving the field takes over the name (IDE-192); an empty one gives up.
  await page.getByRole('button', { name: 'Neue Datei' }).click()
  await nameField(page).fill('left.ts')
  await page.getByTestId('area-editor').click()
  await expect(nameField(page)).toHaveCount(0)
  await expect(row(page, 'left.ts')).toBeVisible()
  expect(readdirSync(join(root, 'src/helpers'))).toEqual(['left.ts'])
  await page.getByRole('button', { name: 'Neue Datei' }).click()
  await nameField(page).fill('')
  await page.getByTestId('area-editor').click()
  await expect(nameField(page)).toHaveCount(0)
  expect(readdirSync(join(root, 'src/helpers'))).toEqual(['left.ts'])
  // A name that does not fit keeps the field open, with its message.
  await page.getByRole('button', { name: 'Neue Datei' }).click()
  await nameField(page).fill('../escape.ts')
  await page.getByTestId('area-editor').click()
  await expect(nameField(page)).toHaveCount(1)
  await expect(page.getByTestId('name-error')).toBeVisible()
  await nameField(page).press('Escape')
  await expect(nameField(page)).toHaveCount(0)
  expect(readdirSync(join(root, 'src')).sort()).toEqual([
    'aaa.ts',
    'helpers',
    'main.ts',
    'units.ts',
  ])
  expect(errors).toEqual([])
})

test('renames, also only the case, and never onto another entry', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await openWith(endurance, 'weather', ['src/main.ts', 'a.ts', 'b.ts'])
  await row(page, 'a.ts').click()

  await page.keyboard.press('F2')

  await expect(nameField(page)).toHaveAccessibleName('Neuer Name für a.ts')
  await expect(nameField(page)).toHaveValue('a.ts')
  // The extension stays when one just types.
  await page.keyboard.type('b')
  await expect(nameField(page)).toHaveValue('b.ts')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('name-error')).toHaveText('„b.ts“ gibt es schon.')
  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('a.ts')
  expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('b.ts')

  await nameField(page).fill('A.ts')
  await page.keyboard.press('Enter')
  await expect(row(page, 'A.ts')).toBeFocused()
  await expectRows(page, ['src', 'A.ts', 'b.ts'])
  expect(readdirSync(root).sort()).toEqual(['A.ts', 'b.ts', 'src'])

  // An expanded folder stays expanded under its new name. Shift+F6 as in WebStorm.
  await row(page, 'src').click()
  await page.keyboard.press('Shift+F6')
  await nameField(page).fill('Src')
  await page.keyboard.press('Enter')
  await expectRows(page, ['Src', '  main.ts', 'A.ts', 'b.ts'])
  await expect(row(page, 'Src')).toBeFocused()
  writeFileSync(join(root, 'Src/new.ts'), '')
  await expectRows(page, ['Src', '  main.ts', '  new.ts', 'A.ts', 'b.ts'])
  expect(errors).toEqual([])
})

test('moves to the Trash only after the question is confirmed', async ({ endurance }) => {
  const { app, page, tempDir, errors } = endurance
  await stubTrash(app, join(tempDir, 'bin'))
  const root = await openWith(endurance, 'weather', ['src/main.ts', 'a.ts', 'b.ts'])
  await answerWith(app, cancel)
  await row(page, 'a.ts').click()

  await page.keyboard.press('Delete')

  await expect.poll(async () => (await questions(app)).length).toBe(1)
  expect((await questions(app))[0]).toMatchObject({
    message: '„a.ts“ in den Papierkorb legen?',
    buttons: ['In den Papierkorb', 'Abbrechen'],
    cancelId: cancel,
  })
  await expect(row(page, 'a.ts')).toBeFocused()
  expect(await trashed(app)).toEqual([])
  expect(existsSync(join(root, 'a.ts'))).toBe(true)

  await answerWith(app, confirm)
  await page.keyboard.press('ControlOrMeta+Backspace')

  await expectRows(page, ['src', 'b.ts'])
  await expect(row(page, 'b.ts')).toBeFocused()
  expect(await trashed(app)).toEqual([join(root, 'a.ts')])

  await row(page, 'src').click({ button: 'right' })
  await menuItem(page, 'In den Papierkorb legen').click()

  await expectRows(page, ['b.ts'])
  expect((await questions(app))[2]?.detail).toContain('mit seinem gesamten Inhalt')
  expect(await trashed(app)).toEqual([join(root, 'a.ts'), join(root, 'src')])
  expect(errors).toEqual([])
})

test('asks nothing on the bare Backspace, and opens a file or a folder from its menu (IDE-176)', async ({
  endurance,
}) => {
  const { app, page, tempDir, errors } = endurance
  await stubTrash(app, join(tempDir, 'bin'))
  const root = await openWith(endurance, 'weather', ['src/main.ts', 'a.ts'])
  await row(page, 'a.ts').click()

  await page.keyboard.press('Backspace')

  // Not "nothing yet": the question would arrive within this time, and it must not.
  await page.waitForTimeout(500)
  expect(await questions(app)).toEqual([])
  expect(existsSync(join(root, 'a.ts'))).toBe(true)

  await row(page, 'src').click({ button: 'right' })
  await menuItem(page, 'Aufklappen').click()
  await expectRows(page, ['src', '  main.ts', 'a.ts'])
  await row(page, 'main.ts').click({ button: 'right' })
  await menuItem(page, 'Öffnen').click()
  await expect.poll(async () => (await editorState(page)).activePath).toBe(join(root, 'src/main.ts'))
  expect(errors).toEqual([])
})

test('shows links, and follows none that leads out of the project', async ({ endurance }) => {
  const { app, page, tempDir, errors } = endurance
  await stubTrash(app, join(tempDir, 'bin'))
  const outside = join(tempDir, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  const root = endurance.createFolder('weather')
  mkdirSync(join(root, 'packages/ui'), { recursive: true })
  symlinkSync(join(root, 'packages/ui'), join(root, 'shortcut'))
  symlinkSync(outside, join(root, 'elsewhere'))
  await openWith(endurance, 'weather', ['a.ts'])
  // A file that does open, so that "nothing else was opened" means something below.
  await row(page, 'a.ts').click()

  const elsewhere = row(page, 'elsewhere, Verknüpfung nach außen oder ins Leere')
  await expect(elsewhere).toHaveAttribute('aria-disabled', 'true')
  await expect(elsewhere).not.toHaveAttribute('aria-expanded')
  // A user can click it; Playwright does not click what says it is disabled.
  await elsewhere.click({ force: true })
  await elsewhere.press('Enter')
  await elsewhere.press('ArrowRight')
  await expectRows(page, ['packages', 'shortcut', 'a.ts', 'elsewhere'])
  expect((await editorState(page)).openPaths).toEqual([join(root, 'a.ts')])

  const shortcut = row(page, 'shortcut, Verknüpfung')
  await shortcut.click()
  await expect(shortcut).toHaveAttribute('aria-expanded', 'true')
  // A change at the real place shows up behind the link too.
  writeFileSync(join(root, 'packages/ui/button.vue'), '')
  await expectRows(page, ['packages', 'shortcut', '  button.vue', 'a.ts', 'elsewhere'])

  await elsewhere.press('Delete')

  await expectRows(page, ['packages', 'shortcut', '  button.vue', 'a.ts'])
  expect(await trashed(app)).toEqual([join(root, 'elsewhere')])
  expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  expect(errors).toEqual([])
})

const revealButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Aktive Datei im Baum zeigen', exact: true })

test('shows the active file in the tree with the target button', async ({ endurance }) => {
  const { page, errors } = endurance
  const logs = Array.from({ length: 80 }, (_, index) => `logs/${String(index).padStart(2, '0')}.log`)
  await openWith(endurance, 'weather', [
    ...logs,
    'src/composables/useForecast.ts',
    'src/main.ts',
    'package.json',
  ])

  // Without an active file there is nothing to show.
  await expect(revealButton(page)).toBeDisabled()
  await expect(revealButton(page)).toHaveAttribute('title', 'Aktive Datei im Baum zeigen')

  await row(page, 'src').click()
  await row(page, 'composables').click()
  await row(page, 'useForecast.ts').click()
  await expect(revealButton(page)).toBeEnabled()

  // Hide the file by folding its folder, open a long folder above it, and look at the top.
  await row(page, 'src').click()
  await expect(row(page, 'useForecast.ts')).toHaveCount(0)
  await row(page, 'logs').click()
  await expect(row(page, '00.log')).toBeAttached()
  await tree(page).evaluate((element) => {
    element.closest('.scroll')?.scrollTo({ top: 0 })
  })

  await revealButton(page).click()

  const file = row(page, 'useForecast.ts')
  await expect(file).toHaveAttribute('aria-selected', 'true')
  await expect(file).toBeFocused()
  await expect(row(page, 'src')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, 'composables')).toHaveAttribute('aria-expanded', 'true')
  // The file is inside the visible part of the scrolled tree.
  await expect
    .poll(() =>
      file.evaluate((element) => {
        const area = element.closest('.scroll')?.getBoundingClientRect()
        const box = element.getBoundingClientRect()
        return area !== undefined && box.top >= area.top && box.bottom <= area.bottom
      }),
    )
    .toBe(true)
  // What was open stays open (the rows above are out of sight, so look at the top again).
  await tree(page).evaluate((element) => {
    element.closest('.scroll')?.scrollTo({ top: 0 })
  })
  await expect(row(page, 'logs')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, '00.log')).toBeAttached()
  expect(errors).toEqual([])
})

test('draws only the rows in sight of a long folder, and the keys still reach every row (IDE-177)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const names = Array.from({ length: 1500 }, (_, index) => `long/f-${String(index).padStart(4, '0')}.ts`)
  await openWith(endurance, 'wide', names)

  await row(page, 'long').click()
  await expect(row(page, 'f-0000.ts')).toBeVisible()
  // A page of rows, not 1,500.
  expect(await tree(page).getByRole('treeitem').count()).toBeLessThan(80)
  await expect(row(page, 'f-1499.ts')).toHaveCount(0)

  // The screen reader still hears where a row stands in the whole list.
  await expect(row(page, 'f-0000.ts')).toHaveAttribute('aria-setsize', '1500')
  await expect(row(page, 'f-0000.ts')).toHaveAttribute('aria-posinset', '1')

  // End goes to the last row, which is not drawn until it is the one with the focus.
  await row(page, 'f-0000.ts').click()
  await page.keyboard.press('End')
  await expect(row(page, 'f-1499.ts')).toBeFocused()
  await expect(row(page, 'f-1499.ts')).toHaveAttribute('aria-posinset', '1500')
  await expect(row(page, 'f-0000.ts')).toHaveCount(0)
  expect(await tree(page).getByRole('treeitem').count()).toBeLessThan(80)

  await page.keyboard.press('ArrowUp')
  await expect(row(page, 'f-1498.ts')).toBeFocused()

  await page.keyboard.press('Home')
  await expect(row(page, 'long')).toBeFocused()
  await expect(row(page, 'f-1499.ts')).toHaveCount(0)

  // Scrolling draws the rows that come into sight.
  await tree(page).evaluate((element) => {
    element.closest('.scroll')?.scrollTo({ top: 600 * 26 })
  })
  await expect(row(page, 'f-0600.ts')).toBeAttached()
  await expect(row(page, 'f-0000.ts')).toHaveCount(0)
  expect(errors).toEqual([])
})
