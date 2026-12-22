import type { ElectronApplication, Locator, Page } from '@playwright/test'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { documentStart } from './platform'

declare global {
  // In the main process of the app under test.
  var messageBoxStub: {
    answer: number
    asked: Electron.MessageBoxSyncOptions[]
    /** The questions that do not block the app, and the button they get. */
    askedLater: Electron.MessageBoxOptions[]
    answerLater: number
  }
}

/** The buttons of the native question before the page is unloaded. */
const stay = 0
const discard = 1

/**
 * The native question about unsaved text never shows in a test. Unless a test says otherwise it
 * answers "Verwerfen", or closing the app after a test would wait for a click.
 */
async function stubMessageBox(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    globalThis.messageBoxStub = { answer, asked: [], askedLater: [], answerLater: 0 }
    dialog.showMessageBoxSync = ((...args: unknown[]) => {
      globalThis.messageBoxStub.asked.push(args.at(-1) as Electron.MessageBoxSyncOptions)
      return globalThis.messageBoxStub.answer
    }) as typeof dialog.showMessageBoxSync
    // The question before a project closes does not block the app (IDE-192).
    const harnessStub = dialog.showMessageBox as (...args: unknown[]) => Promise<unknown>
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const question = args.at(-1) as Electron.MessageBoxOptions
      // On Windows the question before the window closes does not block either (IDE-154): the
      // same question and the same answer as in `showMessageBoxSync` above.
      if (question.message === 'Endurance beenden?') {
        globalThis.messageBoxStub.asked.push(question)
        return { response: globalThis.messageBoxStub.answer, checkboxChecked: false }
      }
      // The other questions (trusting a folder) stay with the harness.
      if (!question.message?.endsWith('schließen?')) return harnessStub(...args)
      globalThis.messageBoxStub.askedLater.push(question)
      return { response: globalThis.messageBoxStub.answerLater, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, discard)
}

/** Which button the question before a project closes gets: 0 cancel, 1 without saving, 2 save all. */
const answerProjectQuestion = (app: ElectronApplication, answer: number): Promise<void> =>
  app.evaluate((_electron, chosen) => {
    globalThis.messageBoxStub.answerLater = chosen
  }, answer)

const projectQuestions = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(() => globalThis.messageBoxStub.askedLater)

const answerMessageBox = (app: ElectronApplication, answer: number): Promise<void> =>
  app.evaluate((_electron, chosen) => {
    globalThis.messageBoxStub.answer = chosen
  }, answer)

const timesAsked = (app: ElectronApplication): Promise<number> =>
  app.evaluate(() => globalThis.messageBoxStub.asked.length)

test.beforeEach(async ({ endurance }) => {
  await stubMessageBox(endurance.app)
})

function put(root: string, name: string, content: string | Buffer): string {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** The way other programs, Claude included, replace a file: as a whole. */
function replaceOutside(path: string, content: string): void {
  writeFileSync(`${path}.tmp`, content)
  renameSync(`${path}.tmp`, path)
}

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
}

/**
 * Asks the editor for a file, with the call that the file tree and the file search use. There
 * is no way to do this by hand yet, so the test reaches for the store.
 */
async function openFile(page: Page, root: string, name: string): Promise<void> {
  await page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').openFile(project.id, path)
    },
    [root, join(root, name)] as const,
  )
}

/** A project with files, and its folder. */
async function projectWith(
  endurance: Endurance,
  files: Record<string, string | Buffer>,
  name = 'demo',
): Promise<string> {
  const [root = ''] = await endurance.openProjects(name)
  for (const [file, content] of Object.entries(files)) put(root, file, content)
  return root
}

const editorArea = (page: Page): Locator => page.getByTestId('area-editor')
/** What a tab says in words about a file that changed or is gone (IDE-176), after its name. */
const noticed = '( \\((gelöscht|Hinweis)\\))?'
const fileTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab', {
    name: new RegExp(`^${name.replace(/\./g, '\\.')}( \\(nicht gespeichert\\))?${noticed}$`),
  })
const unsavedTab = (page: Page, name: string): Locator =>
  page.getByRole('tab', {
    name: new RegExp(`^${name.replace(/\./g, '\\.')} \\(nicht gespeichert\\)${noticed}$`),
  })
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const lines = (page: Page, name: string): Locator => code(page, name).locator('.cm-line')
const notice = (page: Page): Locator => page.getByTestId('disk-notice').filter({ visible: true })
const cursor = (page: Page): Locator => page.getByTestId('cursor-position')
const unsavedDialog = (page: Page): Locator => page.getByRole('dialog')
const scrollTop = (page: Page, name: string): Promise<number> =>
  code(page, name).evaluate((element) => element.closest('.cm-scroller')?.scrollTop ?? -1)

async function open(page: Page, root: string, name: string): Promise<Locator> {
  await openFile(page, root, name)
  const editor = code(page, name.slice(name.lastIndexOf('/') + 1))
  await expect(editor).toBeVisible()
  return editor
}

/** Opens a file and types at its very start, which leaves it unsaved. */
async function dirty(page: Page, root: string, name: string, text: string): Promise<void> {
  const editor = await open(page, root, name)
  await editor.focus()
  await page.keyboard.press(documentStart)
  await page.keyboard.type(text)
  await expect(unsavedTab(page, name)).toBeVisible()
}

/** Longer than the watcher needs to notice a change. */
const letTheWatcherLook = (page: Page): Promise<void> => page.waitForTimeout(1500)

const menuItem = (app: ElectronApplication, id: string): Promise<void> =>
  app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`No menu item ${itemId}`)
    item.click()
  }, id)

const windowCount = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

const numbered = (count: number, label = 'line'): string =>
  Array.from({ length: count }, (_, index) => `const ${label}${index + 1} = ${index + 1}\n`).join('')

test('shows a file with tab, breadcrumb, status bar and the sizes of the design', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, {
    'app/composables/useForecast.ts': "import { ref } from 'vue'\n\nexport const a = 1\n",
  })
  await expect(editorArea(page)).toContainText('Keine Datei geöffnet.')

  const editor = await open(page, root, 'app/composables/useForecast.ts')

  await expect(fileTab(page, 'useForecast.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('breadcrumb')).toHaveText('app › composables › useForecast.ts')
  await expect(lines(page, 'useForecast.ts')).toHaveText([
    "import { ref } from 'vue'",
    '',
    'export const a = 1',
    '',
  ])
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 1')
  await expect(page.getByTestId('file-language')).toHaveText('TypeScript')
  await lines(page, 'useForecast.ts').nth(2).click()
  await page.keyboard.press('End')
  await expect(cursor(page)).toHaveText('Zeile 3, Spalte 19')

  const tabBar = await page.getByRole('tablist', { name: 'Offene Dateien' }).boundingBox()
  const breadcrumb = await page.getByTestId('breadcrumb').boundingBox()
  expect(tabBar?.height).toBeCloseTo(35, 0) // 36 px with the line below
  expect(breadcrumb?.height).toBe(28)
  const style = await editor.evaluate((element) => {
    const line = element.querySelector('.cm-line') as HTMLElement
    const computed = getComputedStyle(line)
    const range = document.createRange()
    range.selectNodeContents(line)
    const scroller = element.closest('.cm-scroller') as HTMLElement
    return {
      font: computed.fontFamily,
      size: computed.fontSize,
      lineHeight: computed.lineHeight,
      textStart: range.getBoundingClientRect().x - scroller.getBoundingClientRect().x,
    }
  })
  expect(style.font).toContain('IBM Plex Mono')
  expect(style).toMatchObject({ size: '13px', lineHeight: '21px', textStart: 56 })
  expect(errors).toEqual([])
})

const purple = 'rgb(123, 57, 235)'
const green = 'rgb(19, 117, 56)'
const gray = 'rgb(91, 102, 117)'
const blue = 'rgb(29, 78, 216)'
const amber = 'rgb(164, 76, 8)'

const samples: {
  file: string
  language: string
  content: string
  colors: Record<string, string>
}[] = [
  {
    file: 'a.ts',
    language: 'TypeScript',
    content: "// note\nexport function load(id: string) {\n  return 'ok'\n}\n",
    colors: { '// note': gray, export: purple, load: blue, string: amber, "'ok'": green },
  },
  {
    file: 'App.vue',
    language: 'Vue',
    content:
      '<script setup lang="ts">\nconst a = 1\n</script>\n<template>\n  <div class="x">{{ a }}</div>\n</template>\n<style scoped lang="scss">\n// scss only\n$gap: 4px;\n</style>\n',
    // A line comment only exists in SCSS: plain CSS would not read it as one.
    colors: { const: purple, div: blue, '"x"': green, '// scss only': gray },
  },
  {
    file: 'a.scss',
    language: 'SCSS',
    content: '// note\n$gap: 4px;\n.card {\n  padding: $gap;\n}\n',
    colors: { '// note': gray, $gap: amber, padding: blue },
  },
  {
    file: 'a.py',
    language: 'Python',
    content: "# note\ndef load():\n    return 'ok'\n",
    colors: { '# note': gray, def: purple, "'ok'": green },
  },
  {
    file: 'A.swift',
    language: 'Swift',
    content: '// note\nfunc load() -> String {\n  return "ok"\n}\n',
    colors: { '// note': gray, func: purple, '"ok"': green },
  },
  {
    file: 'a.json',
    language: 'JSON',
    content: '{\n  "name": "endurance",\n  "on": true\n}\n',
    colors: { '"name"': blue, '"endurance"': green, true: purple },
  },
  {
    file: 'a.md',
    language: 'Markdown',
    content: '# Title\n\nSome `code` here.\n',
    colors: { ' Title': blue, code: green },
  },
]

test('colors every language of the ticket, with the fonts of the app', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(
    endurance,
    Object.fromEntries(samples.map((sample) => [sample.file, sample.content])),
  )
  await page.evaluate(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`CSP: ${event.effectiveDirective} ${event.blockedURI}`)
    })
  })

  for (const sample of samples) {
    const editor = await open(page, root, sample.file)
    await expect(page.getByTestId('file-language'), sample.file).toHaveText(sample.language)
    const found = (): Promise<Record<string, string>> =>
      editor.evaluate((element, wanted) => {
        const spans = [...element.querySelectorAll('span')]
        return Object.fromEntries(
          wanted.map((text) => {
            const span = spans.find((each) => each.textContent === text)
            return [text, span ? getComputedStyle(span).color : 'not marked']
          }),
        )
      }, Object.keys(sample.colors))
    await expect.poll(found, { message: sample.file }).toEqual(sample.colors)
  }

  await open(page, root, 'a.ts')
  const comment = code(page, 'a.ts').getByText('// note')
  await expect(comment).toHaveCSS('font-style', 'italic')
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some(
          (font) =>
            font.family.includes('IBM Plex Mono') &&
            font.style === 'italic' &&
            font.status === 'loaded',
        ),
      ),
    )
    .toBe(true)
  expect(errors).toEqual([])
})

test('searches in the file, in German', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'one two one\n' })
  const editor = await open(page, root, 'a.ts')
  await editor.focus()

  await page.keyboard.press('ControlOrMeta+f')

  const field = page.getByRole('textbox', { name: 'Suchen', exact: true })
  await expect(field).toBeFocused()
  for (const name of ['Nächste', 'Vorherige', 'Alle', 'Ersetzen', 'Alle ersetzen']) {
    await expect(editorArea(page).getByRole('button', { name, exact: true }), name).toBeVisible()
  }
  await expect(editorArea(page)).toContainText('Groß-/Kleinschreibung')
  // The panel reacts to keys, as typed by a person.
  await field.pressSequentially('one')
  await expect(editor.locator('.cm-searchMatch')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('saves with ⌘S and keeps line breaks, byte order mark, mode and links', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'real/run.ts': '﻿const a = 1\r\n' })
  const target = join(root, 'real/run.ts')
  chmodSync(target, 0o754)
  symlinkSync('real/run.ts', join(root, 'link.ts'))

  await open(page, root, 'link.ts')
  await lines(page, 'link.ts').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('const b = 2')
  await expect(unsavedTab(page, 'link.ts')).toBeVisible()
  expect(readFileSync(target, 'utf8'), 'nothing is saved by itself').toBe('﻿const a = 1\r\n')

  await page.keyboard.press('ControlOrMeta+s')

  await expect.poll(() => readFileSync(target, 'utf8')).toBe(
    '﻿const a = 1\r\nconst b = 2\r\n',
  )
  await expect(unsavedTab(page, 'link.ts')).toHaveCount(0)
  expect(lstatSync(join(root, 'link.ts')).isSymbolicLink()).toBe(true)
  expect(statSync(target).mode & 0o7777).toBe(0o754)
  expect(errors).toEqual([])
})

test('saves again and again while typing, without ever seeing a change from outside', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': '\n' })
  await dirty(page, root, 'a.ts', 'a')

  for (const letter of 'bcdef') {
    await page.keyboard.press('ControlOrMeta+s')
    // At once, while the save is on its way.
    await page.keyboard.type(letter)
    await page.waitForTimeout(250)
  }
  await letTheWatcherLook(page)

  await expect(notice(page)).toHaveCount(0)
  await expect(lines(page, 'a.ts').first()).toHaveText('abcdef')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(join(root, 'a.ts'), 'utf8')).toBe('abcdef\n')
  await letTheWatcherLook(page)
  await expect(notice(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('reloads a saved file that changed outside, keeping cursor and scroll position', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': numbered(300) })
  const editor = await open(page, root, 'a.ts')
  await editor.focus()
  for (let step = 0; step < 120; step++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await expect(cursor(page)).toHaveText('Zeile 121, Spalte 20')
  const active = editor.locator('.cm-activeLine')
  const before = (await active.boundingBox())?.y ?? 0
  expect(await scrollTop(page, 'a.ts')).toBeGreaterThan(500)

  // Two new lines at the top and a change at the bottom.
  const changed = `// new\n// new\n${numbered(300).replace('line300 = 300', 'line300 = 0')}`
  replaceOutside(join(root, 'a.ts'), changed)

  await expect(cursor(page)).toHaveText('Zeile 123, Spalte 20')
  await expect(active).toHaveText('const line121 = 121')
  await expect.poll(async () => Math.abs(((await active.boundingBox())?.y ?? 0) - before)).toBe(0)
  await expect(unsavedTab(page, 'a.ts')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)

  // The same while another file is shown.
  put(root, 'b.ts', 'b\n')
  await open(page, root, 'b.ts')
  replaceOutside(join(root, 'a.ts'), `// newer\n${changed}`)
  await letTheWatcherLook(page)
  await fileTab(page, 'a.ts').click()
  await expect(cursor(page)).toHaveText('Zeile 124, Spalte 20')
  await expect(active).toHaveText('const line121 = 121')
  await expect.poll(async () => Math.abs(((await active.boundingBox())?.y ?? 0) - before)).toBe(0)
  expect(errors).toEqual([])
})

test('never overwrites a change from outside: the user chooses', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  const path = join(root, 'a.ts')
  await dirty(page, root, 'a.ts', 'mine ')

  replaceOutside(path, 'theirs\n')

  await expect(notice(page)).toContainText('außerhalb von Endurance geändert')
  await expect(lines(page, 'a.ts').first()).toHaveText('mine base')
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+s')
  await letTheWatcherLook(page)
  expect(readFileSync(path, 'utf8'), '⌘S does not decide').toBe('theirs\n')

  await notice(page).getByRole('button', { name: 'Meine Fassung speichern' }).click()
  await expect.poll(() => readFileSync(path, 'utf8')).toBe('mine base\n')
  await expect(notice(page)).toHaveCount(0)
  // IDE-195: the button that had the focus is gone; the focus is in the text, not on the page.
  await expect(code(page, 'a.ts')).toBeFocused()

  // The other way round. Saving at once, before the watcher can have noticed anything.
  await code(page, 'a.ts').focus()
  await page.keyboard.type('again ')
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()
  replaceOutside(path, 'theirs again\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(notice(page)).toContainText('außerhalb von Endurance geändert')
  expect(readFileSync(path, 'utf8'), 'saving checks again').toBe('theirs again\n')
  await notice(page).getByRole('button', { name: 'Fassung der Datei laden' }).click()
  await expect(lines(page, 'a.ts').first()).toHaveText('theirs again')
  await expect(unsavedTab(page, 'a.ts')).toHaveCount(0)
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(lines(page, 'a.ts').first()).toHaveText('mine again base')
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()
  expect(errors).toEqual([])
})

test('shows the two versions side by side before the user chooses (IDE-192)', async ({ endurance }) => {
  const { page, errors } = endurance
  // A folder that is no repository: the comparison does not need git.
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  const path = join(root, 'a.ts')
  await dirty(page, root, 'a.ts', 'mine ')
  replaceOutside(path, 'theirs\n')
  await expect(notice(page)).toContainText('außerhalb von Endurance geändert')

  const showButton = notice(page).getByRole('button', { name: 'Unterschiede anzeigen' })
  await expect(showButton).toBeVisible()
  await showButton.click()

  const comparison = page.getByTestId('git-diff')
  await expect(comparison.getByTestId('git-diff-before')).toHaveText('Auf der Platte')
  await expect(comparison.getByTestId('git-diff-after')).toHaveText('Im Editor')
  await expect(comparison.locator('.cm-merge-a .cm-line')).toHaveText(['theirs', ''])
  await expect(comparison.locator('.cm-merge-b .cm-line')).toHaveText(['mine base', ''])

  // Nothing is decided: back in the file, the notice and the file on disk are as they were.
  await comparison.getByRole('button', { name: 'Datei öffnen' }).click()
  await expect(notice(page)).toContainText('außerhalb von Endurance geändert')
  expect(readFileSync(path, 'utf8')).toBe('theirs\n')
  expect(errors).toEqual([])
})

test('keeps the text of a file that is deleted or renamed outside, and says so', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'precious\n', 'b.ts': 'other\n' })
  await open(page, root, 'a.ts')

  renameSync(join(root, 'a.ts'), join(root, 'renamed.ts'))

  await expect(notice(page)).toContainText('gelöscht oder umbenannt')
  // Nothing was typed: closing and quitting have nothing to ask about (IDE-189).
  await expect(fileTab(page, 'a.ts')).toBeVisible()
  await expect(unsavedTab(page, 'a.ts')).toHaveCount(0)
  await expect(lines(page, 'a.ts').first()).toHaveText('precious')
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+s')
  await letTheWatcherLook(page)
  expect(existsSync(join(root, 'a.ts')), '⌘S does not bring it back').toBe(false)

  await notice(page).getByRole('button', { name: 'Datei neu anlegen' }).click()
  await expect(notice(page)).toHaveCount(0)
  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('precious\n')

  rmSync(join(root, 'a.ts'))
  await expect(notice(page)).toContainText('gelöscht oder umbenannt')
  put(root, 'a.ts', 'precious\n')
  await expect(notice(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('closes the tabs of what the tree moves to the Trash, and keeps typed text', async ({
  endurance,
}) => {
  const { app, page, tempDir, errors } = endurance
  const bin = join(tempDir, 'bin')
  mkdirSync(bin)
  // The Trash question never shows, and nothing goes into the real Trash: it moves into `bin`.
  await app.evaluate(({ dialog, shell }, folder) => {
    const fs = process.getBuiltinModule('node:fs')
    const questions: Electron.MessageBoxOptions[] = []
    ;(globalThis as unknown as { trashQuestions: typeof questions }).trashQuestions = questions
    dialog.showMessageBox = (async (...args: unknown[]) => {
      // The question about trusting a folder (IDE-130) is not one about the Trash.
      const trust = globalThis.trustStub.answer(args.at(-1) as Electron.MessageBoxOptions)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      questions.push(args.at(-1) as Electron.MessageBoxOptions)
      return { response: 0, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
    let count = 0
    shell.trashItem = async (path) => {
      fs.renameSync(path, `${folder}/${++count}`)
    }
  }, bin)
  // Only the Trash questions: this stub also gets the one about trusting the folder.
  const questions = (): Promise<Electron.MessageBoxOptions[]> =>
    app.evaluate(() =>
      (
        globalThis as unknown as { trashQuestions: Electron.MessageBoxOptions[] }
      ).trashQuestions.filter((question) => question.message?.includes('Papierkorb')),
    )
  const root = await projectWith(endurance, {
    'a.ts': 'one\n',
    'dir/b.ts': 'two\n',
    'dir/c.ts': 'three\n',
    'keep.ts': 'four\n',
  })
  const treeRow = (name: string): Locator =>
    page.getByRole('tree').getByRole('treeitem', { name, exact: true })
  const trash = async (name: string): Promise<void> => {
    await treeRow(name).click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'In den Papierkorb legen', exact: true }).click()
  }
  await open(page, root, 'a.ts')
  await open(page, root, 'dir/b.ts')
  await open(page, root, 'keep.ts')
  const typedInto = await open(page, root, 'dir/c.ts')
  await typedInto.focus()
  await page.keyboard.press(documentStart)
  await page.keyboard.type('typed ')
  await expect(unsavedTab(page, 'c.ts')).toBeVisible()

  await trash('a.ts')

  await expect(fileTab(page, 'a.ts')).toHaveCount(0)
  await expect(fileTab(page, 'b.ts')).toBeVisible()
  expect((await questions())[0]?.detail).not.toContain('ungespeichert')

  await trash('dir')

  await expect(fileTab(page, 'b.ts')).toHaveCount(0)
  await expect(unsavedTab(page, 'c.ts')).toBeVisible()
  expect((await questions())[1]?.detail).toContain(`Offen mit ungespeichertem Text: ${join('dir', 'c.ts')}.`)
  await expect(notice(page)).toContainText('liegt im Papierkorb')
  await expect(lines(page, 'c.ts').first()).toHaveText('typed three')
  await expect(fileTab(page, 'keep.ts')).toBeVisible()

  // The text is not lost: it can be written again.
  await notice(page).getByRole('button', { name: 'Datei neu anlegen' }).click()
  await expect(notice(page)).toHaveCount(0)
  expect(readFileSync(join(root, 'dir/c.ts'), 'utf8')).toBe('typed three\n')
  expect(errors).toEqual([])
})

test('does not pull the focus into the editor later for a file that was refused (IDE-149)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, {
    'data.bin': Buffer.from([0x89, 0x50, 0, 0]),
    'next.ts': 'export const next = 1\n',
  })

  // What quick open does: shows the file and asks for the cursor in it.
  await page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: {
          config: {
            globalProperties: {
              $pinia: {
                _s: Map<string, { projects?: { id: string; root: string }[]; showFile?: (id: string, path: string) => void }>
              }
            }
          }
        }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects')?.projects?.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor')?.showFile?.(project.id, path)
    },
    [root, join(root, 'data.bin')] as const,
  )
  await expect(editorArea(page).getByTestId('editor-refused')).toContainText('Binärdatei')

  const row = page.getByRole('tree').getByRole('treeitem', { name: 'next.ts', exact: true })
  await row.click()

  await expect(code(page, 'next.ts')).toBeVisible()
  await expect(row).toBeFocused()
  await expect(code(page, 'next.ts')).not.toBeFocused()
  expect(errors).toEqual([])
})

test('says why it does not open a file, and why it could not save', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, {
    // Not "image.png": pictures open as images (editor-image.spec.ts).
    'data.bin': Buffer.from([0x89, 0x50, 0, 0]),
    'latin1.txt': Buffer.from([0x47, 0x72, 0xfc]),
    'huge.txt': Buffer.alloc(5 * 1024 * 1024 + 1, 'a'),
    'locked.ts': 'keep\n',
  })
  const reasons = {
    'data.bin': 'Binärdatei',
    'latin1.txt': 'nicht in UTF-8',
    'huge.txt': 'größer als 5 MB',
  }
  for (const [name, reason] of Object.entries(reasons)) {
    await openFile(page, root, name)
    await expect(editorArea(page).getByTestId('editor-refused'), name).toContainText(reason)
    await expect(page.getByTestId('live-polite'), name).toContainText(reason)
    await expect(code(page, name)).toHaveCount(0)
  }

  chmodSync(join(root, 'locked.ts'), 0o444)
  await dirty(page, root, 'locked.ts', 'x')
  await page.keyboard.press('ControlOrMeta+s')

  await expect(editorArea(page).getByTestId('save-notice')).toContainText(
    'Speichern fehlgeschlagen. Die Datei ist schreibgeschützt.',
  )
  // Said once, by the announcer (IDE-172)
  await expect(page.getByTestId('live-assertive')).toContainText('Speichern fehlgeschlagen')
  await expect(unsavedTab(page, 'locked.ts')).toBeVisible()
  expect(readFileSync(join(root, 'locked.ts'), 'utf8')).toBe('keep\n')
  expect(errors).toEqual([])
})

test('⌘W closes the file tab and never the window', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'a\n', 'b.ts': 'b\n' })
  await open(page, root, 'a.ts')
  await open(page, root, 'b.ts')

  const menu = await app.evaluate(({ Menu }) => {
    const found: { label: string; role: string; accelerator: string }[] = []
    const walk = (items: Electron.MenuItem[]): void => {
      for (const item of items) {
        found.push({
          label: item.label,
          role: item.role ?? '',
          accelerator: String(item.accelerator ?? ''),
        })
        if (item.submenu) walk(item.submenu.items)
      }
    }
    walk(Menu.getApplicationMenu()?.items ?? [])
    return found
  })
  const commandW = menu.filter((item) => /^(CmdOrCtrl|CommandOrControl|Command|Cmd)\+W$/i.test(item.accelerator))
  expect(commandW.map((item) => item.label)).toEqual(['Tab schließen'])
  expect(menu.find((item) => item.role === 'close')?.accelerator).toBe('Shift+CmdOrCtrl+W')
  const roles = menu.map((item) => item.role.toLowerCase())
  for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectall', 'quit']) {
    expect(roles, role).toContain(role)
  }
  // Reloading goes through the app, which asks first while terminals run jobs.
  expect(roles, 'reloads without asking').not.toContain('reload')
  expect(menu.find((item) => item.accelerator === 'CmdOrCtrl+R')?.label).toBe('Neu laden')

  await menuItem(app, 'close-file-tab')
  await expect(fileTab(page, 'b.ts')).toHaveCount(0)
  await expect(fileTab(page, 'a.ts')).toHaveAttribute('aria-selected', 'true')
  await menuItem(app, 'close-file-tab')
  await expect(editorArea(page)).toContainText('Keine Datei geöffnet.')
  // Without a file tab, ⌘W does nothing.
  await menuItem(app, 'close-file-tab')
  await page.waitForTimeout(300)
  expect(await windowCount(app)).toBe(1)
  await expect(page.getByTestId('area-editor')).toBeVisible()
  expect(errors).toEqual([])
})

test('asks before a file tab with unsaved text closes', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  const path = join(root, 'a.ts')
  await dirty(page, root, 'a.ts', 'x')

  await menuItem(app, 'close-file-tab')
  await expect(unsavedDialog(page)).toContainText('Änderungen an „a.ts“ speichern?')
  await unsavedDialog(page).getByRole('button', { name: 'Abbrechen' }).click()
  await expect(unsavedDialog(page)).toBeHidden()
  await expect(lines(page, 'a.ts').first()).toHaveText('xbase')

  // With the mouse, and out with Escape.
  await page.getByTitle('a.ts schließen').click()
  await expect(unsavedDialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(unsavedDialog(page)).toBeHidden()
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()

  await page.getByTitle('a.ts schließen').click()
  await unsavedDialog(page).getByRole('button', { name: 'Verwerfen' }).click()
  await expect(fileTab(page, 'a.ts')).toHaveCount(0)
  expect(readFileSync(path, 'utf8')).toBe('base\n')

  await dirty(page, root, 'a.ts', 'y')
  await menuItem(app, 'close-file-tab')
  // The suggested answer has the focus.
  await expect(unsavedDialog(page).getByRole('button', { name: 'Speichern' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(fileTab(page, 'a.ts')).toHaveCount(0)
  expect(readFileSync(path, 'utf8')).toBe('ybase\n')
  expect(errors).toEqual([])
})

const tabMenu = (page: Page): Locator => page.getByRole('menu')
const tabMenuItem = (page: Page, name: string): Locator =>
  tabMenu(page).getByRole('menuitem', { name, exact: true })
const openTabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab')

test('closes one, the others or all tabs from a context menu, also from the keyboard', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'a\n', 'b.ts': 'b\n', 'c.ts': 'c\n' })
  for (const name of ['a.ts', 'b.ts', 'c.ts']) await open(page, root, name)

  // A right click works on the tab it is on, whichever is in front.
  await fileTab(page, 'a.ts').click({ button: 'right' })
  await expect(tabMenu(page)).toHaveAccessibleName('Aktionen für a.ts')
  await expect(tabMenu(page).getByRole('menuitem')).toHaveText([
    'Schließen',
    'Andere schließen',
    'Alle schließen',
    'Blame anzeigen',
    /^Pfad kopieren/,
    'Absoluten Pfad kopieren',
  ])
  // Closing, blame and path are told apart by lines (IDE-176).
  await expect(tabMenu(page).getByRole('separator')).toHaveCount(2)
  await expect(tabMenuItem(page, 'Schließen')).toBeFocused()
  await tabMenuItem(page, 'Schließen').click()
  await expect(tabMenu(page)).toHaveCount(0)
  await expect(openTabs(page)).toHaveText(['b.ts', 'c.ts'])

  // The keyboard: the context menu key or Shift+F10 on the tab, Escape back to it.
  await fileTab(page, 'b.ts').focus()
  await page.keyboard.press('Shift+F10')
  await expect(tabMenu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tabMenu(page)).toHaveCount(0)
  await expect(fileTab(page, 'b.ts')).toBeFocused()
  await page.keyboard.press('ContextMenu')
  await expect(tabMenu(page)).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(tabMenuItem(page, 'Andere schließen')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(openTabs(page)).toHaveText(['b.ts'])
  await expect(fileTab(page, 'b.ts')).toBeFocused()

  // Nothing else to close.
  await fileTab(page, 'b.ts').click({ button: 'right' })
  await expect(tabMenuItem(page, 'Andere schließen')).toBeDisabled()
  await expect(tabMenuItem(page, 'Schließen')).toBeEnabled()
  await page.keyboard.press('ArrowDown')
  await expect(tabMenuItem(page, 'Alle schließen'), 'disabled items are skipped').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(editorArea(page)).toContainText('Keine Datei geöffnet.')
  expect(errors).toEqual([])
})

test('ties the tabs to their panel, closes only on Delete, and says in words what a tab shows by colour (IDE-176)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'a\n', 'b.ts': 'b\n' })
  await open(page, root, 'a.ts')
  await open(page, root, 'b.ts')

  const panel = page.getByRole('tabpanel', { name: 'b.ts' })
  await expect(panel).toBeVisible()
  const id = await panel.getAttribute('id')
  await expect(fileTab(page, 'b.ts')).toHaveAttribute('aria-controls', id ?? 'no id')
  await expect(fileTab(page, 'a.ts')).toHaveAttribute('aria-controls', id ?? 'no id')

  await fileTab(page, 'b.ts').focus()
  await page.keyboard.press('Backspace')
  await expect(openTabs(page)).toHaveCount(2)
  await page.keyboard.press('Delete')
  await expect(openTabs(page)).toHaveText(['a.ts'])

  // A file that is gone from the disk keeps its tab and says so in the name.
  rmSync(join(root, 'a.ts'))
  await expect(fileTab(page, 'a.ts')).toHaveAccessibleName('a.ts (gelöscht)')
  expect(errors).toEqual([])
})

test('asks about unsaved files when the context menu closes several tabs', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n', 'b.ts': 'b\n', 'c.ts': 'c\n' })
  const path = join(root, 'a.ts')
  await dirty(page, root, 'a.ts', 'x')
  await open(page, root, 'b.ts')
  await open(page, root, 'c.ts')

  await fileTab(page, 'c.ts').click({ button: 'right' })
  await expect(tabMenu(page)).toBeVisible()
  await tabMenuItem(page, 'Alle schließen').click()
  await expect(unsavedDialog(page)).toContainText('Änderungen an „a.ts“ speichern?')
  await unsavedDialog(page).getByRole('button', { name: 'Abbrechen' }).click()
  await expect(unsavedDialog(page)).toBeHidden()
  await expect(openTabs(page), 'Abbrechen ends the series: every tab stays (IDE-192)').toHaveCount(3)
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()

  await open(page, root, 'b.ts')
  await fileTab(page, 'b.ts').click({ button: 'right' })
  await tabMenuItem(page, 'Andere schließen').click()
  await unsavedDialog(page).getByRole('button', { name: 'Verwerfen' }).click()
  await expect(openTabs(page)).toHaveText(['b.ts'])
  expect(readFileSync(path, 'utf8')).toBe('base\n')

  // Two unsaved files are one question, with both in it.
  await dirty(page, root, 'a.ts', 'y')
  await dirty(page, root, 'b.ts', 'z')
  await fileTab(page, 'b.ts').click({ button: 'right' })
  await tabMenuItem(page, 'Alle schließen').click()
  await expect(unsavedDialog(page)).toContainText('Änderungen an 2 Dateien speichern?')
  await expect(unsavedDialog(page).getByRole('listitem')).toHaveText(['b.ts', 'a.ts'])
  await unsavedDialog(page).getByRole('button', { name: 'Speichern' }).click()
  await expect(editorArea(page)).toContainText('Keine Datei geöffnet.')
  await expect(unsavedDialog(page), 'no second question').toBeHidden()
  expect(readFileSync(path, 'utf8')).toBe('ybase\n')
  expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('zb\n')
  expect(errors).toEqual([])
})

test('asks before a project tab with unsaved text closes', async ({ endurance }) => {
  const { page, errors } = endurance
  const [first = '', second = ''] = await endurance.openProjects('first', 'second')
  put(first, 'a.ts', 'a\n')
  put(first, 'b.ts', 'b\n')
  await dirty(page, first, 'a.ts', '1')
  await dirty(page, first, 'b.ts', '2')
  const projectTab = (name: string): Locator =>
    page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })
  await projectTab('second').click()
  await expect(projectTab('second')).toHaveAttribute('aria-selected', 'true')
  expect(second).not.toBe('')
  // IDE-192: the tab of a project in the background shows that it holds unsaved text.
  await expect(projectTab('first')).toHaveAccessibleDescription(/Ungespeicherte Änderungen/)
  await expect(projectTab('second')).not.toHaveAccessibleDescription(/Ungespeicherte Änderungen/)

  // IDE-192: the one native question, with the files, instead of a dialog of the page.
  await answerProjectQuestion(endurance.app, 0)
  await page.getByTitle('first schließen').click()

  await expect.poll(async () => (await projectQuestions(endurance.app)).length).toBe(1)
  const [question] = await projectQuestions(endurance.app)
  expect(question?.message).toBe('„first“ schließen?')
  expect(question?.detail).toContain('2 Dateien sind nicht gespeichert: a.ts, b.ts.')
  expect(question?.buttons).toEqual([
    'Abbrechen',
    'Ohne Speichern schließen',
    'Alle speichern und schließen',
  ])
  await expect(unsavedDialog(page), 'the page asks nothing itself').toHaveCount(0)
  await expect(projectTab('first'), 'the project comes to the front').toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(projectTab('first')).toBeVisible()
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()

  await answerProjectQuestion(endurance.app, 2)
  await page.getByTitle('first schließen').click()
  await expect(projectTab('first')).toHaveCount(0)
  expect(readFileSync(join(first, 'a.ts'), 'utf8')).toBe('1a\n')
  expect(readFileSync(join(first, 'b.ts'), 'utf8')).toBe('2b\n')
  expect(errors).toEqual([])
})

test('quits after "Alle speichern und beenden" with the text on disk, without a second question', async ({
  endurance,
}) => {
  const { app, page } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  await dirty(page, root, 'a.ts', 'saved ')
  await answerMessageBox(app, 2)

  const closed = app.waitForEvent('close')
  void app.evaluate(({ app }) => void setImmediate(() => app.quit()))

  // A second question of the page would get the same "2", which is no "Verwerfen": the app
  // would stay.
  await closed
  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('saved base\n')
})

test('saves all and closes the window with one answer, and keeps it if saving fails', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n', 'b.ts': 'b\n' })
  await dirty(page, root, 'a.ts', '1')
  await dirty(page, root, 'b.ts', '2')
  // The file changed on disk meanwhile: it cannot be saved without a decision.
  writeFileSync(join(root, 'b.ts'), 'theirs\n')
  await answerMessageBox(app, 2)

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await expect.poll(() => timesAsked(app)).toBe(1)
  await expect.poll(() => readFileSync(join(root, 'a.ts'), 'utf8')).toBe('1base\n')
  await page.waitForTimeout(500)
  expect(await windowCount(app), 'one file could not be saved: the window stays').toBe(1)
  expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('theirs\n')
  const question = await app.evaluate(() => globalThis.messageBoxStub.asked[0])
  expect(question?.buttons).toEqual([
    'Abbrechen',
    'Ohne Speichern beenden',
    'Alle speichern und beenden',
  ])
  expect(question?.detail).toContain('a.ts (demo), b.ts (demo)')
  // Or closing the app after the test would save again, and wait.
  await answerMessageBox(app, discard)
  expect(errors).toEqual([])
})

test('asks before reloading, quitting or closing the window would lose text', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  await dirty(page, root, 'a.ts', 'unsaved ')
  await answerMessageBox(app, stay)

  const attempts: [string, () => Promise<unknown>][] = [
    [
      'reload',
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.reload()),
    ],
    [
      'forced reload',
      () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.webContents.reloadIgnoringCache(),
        ),
    ],
    [
      'close the window',
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()),
    ],
    // Not inside the evaluation, which a quit that works would cut off.
    ['quit', () => app.evaluate(({ app }) => void setImmediate(() => app.quit()))],
  ]
  let asked = 0
  for (const [name, attempt] of attempts) {
    await attempt()
    await expect.poll(() => timesAsked(app), { message: name }).toBe(++asked)
    await page.waitForTimeout(500)
    expect(await windowCount(app), name).toBe(1)
    await expect(lines(page, 'a.ts').first(), name).toHaveText('unsaved base')
  }
  const question = await app.evaluate(() => globalThis.messageBoxStub.asked[0])
  expect(question?.buttons).toEqual(['Abbrechen', 'Verwerfen'])

  // The app still works after saying no.
  await code(page, 'a.ts').focus()
  await page.keyboard.type('still ')
  await expect(lines(page, 'a.ts').first()).toHaveText('unsaved still base')

  // Saved text needs no question.
  await page.keyboard.press('ControlOrMeta+s')
  await expect(unsavedTab(page, 'a.ts')).toHaveCount(0)
  const reload = async (): Promise<void> => {
    const loaded = page.waitForEvent('load')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.reload())
    await loaded
  }
  await reload()
  // The tab is there again, with what the disk holds.
  await expect(lines(page, 'a.ts').first()).toHaveText('unsaved still base')
  expect(await timesAsked(app)).toBe(asked)

  // "Verwerfen" lets the reload happen.
  await dirty(page, root, 'a.ts', 'gone ')
  await answerMessageBox(app, discard)
  await reload()
  await expect(lines(page, 'a.ts').first()).toHaveText('unsaved still base')
  await expect(unsavedTab(page, 'a.ts')).toHaveCount(0)
  expect(await timesAsked(app)).toBe(asked + 1)
  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('unsaved still base\n')
  expect(errors).toEqual([])
})

test('quits with unsaved text only after "Verwerfen"', async ({ endurance }) => {
  const { app, page } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'base\n' })
  await dirty(page, root, 'a.ts', 'unsaved ')

  const closed = app.waitForEvent('close')
  const asked = app.evaluate(
    ({ app }) =>
      new Promise<number>((resolve) => {
        app.once('will-quit', () => resolve(globalThis.messageBoxStub.asked.length))
        setImmediate(() => app.quit())
      }),
  )

  expect(await asked).toBe(1)
  await closed
  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('base\n')
})

test('keeps text, cursor, scroll position and undo across file and project tabs', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [first = '', second = ''] = await endurance.openProjects('first', 'second')
  put(first, 'long.ts', numbered(300))
  put(first, 'other.ts', numbered(200, 'other'))
  put(second, 'second.ts', 'second\n')
  const editor = await open(page, first, 'long.ts')
  await editor.focus()
  for (let step = 0; step < 90; step++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.type(' // edited')
  await expect(cursor(page)).toHaveText('Zeile 91, Spalte 28')
  const position = await scrollTop(page, 'long.ts')
  expect(position).toBeGreaterThan(500)
  const projectTab = (name: string): Locator =>
    page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

  async function expectAsLeft(step: string): Promise<void> {
    await expect(cursor(page), step).toHaveText('Zeile 91, Spalte 28')
    await expect(code(page, 'long.ts').locator('.cm-activeLine'), step).toHaveText(
      'const line91 = 91 // edited',
    )
    await expect.poll(() => scrollTop(page, 'long.ts'), { message: step }).toBe(position)
    await expect(unsavedTab(page, 'long.ts'), step).toBeVisible()
  }

  await open(page, first, 'other.ts')
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 1')
  await expect.poll(() => scrollTop(page, 'other.ts'), { message: 'a new file starts at the top' }).toBe(0)
  await fileTab(page, 'long.ts').click()
  await expectAsLeft('after another file')
  // Clicking the tab puts the cursor back into the text.
  await expect(code(page, 'long.ts')).toBeFocused()

  await projectTab('second').click()
  await open(page, second, 'second.ts')
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 1')
  await projectTab('first').click()
  await expectAsLeft('after another project')

  await code(page, 'long.ts').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(code(page, 'long.ts').locator('.cm-activeLine')).toHaveText('const line91 = 91')
  await expect(unsavedTab(page, 'long.ts')).toHaveCount(0)
  expect(errors).toEqual([])
})

const treeRow = (page: Page, name: string): Locator =>
  page.getByRole('tree').getByRole('treeitem', { name, exact: true })

/** Renames an entry the way the user does: F2 in the file tree. */
async function renameInTree(page: Page, name: string, to: string): Promise<void> {
  await treeRow(page, name).focus()
  await page.keyboard.press('F2')
  const field = page.getByRole('textbox', { name: `Neuer Name für ${name}` })
  await field.fill(to)
  await field.press('Enter')
  await expect(treeRow(page, to)).toBeVisible()
}

test('takes open files along when the tree renames them or their folder', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'src/notes.txt': 'const a = 1\n' })
  await treeRow(page, 'src').click()
  await treeRow(page, 'notes.txt').click()
  await code(page, 'notes.txt').focus()
  await page.keyboard.press(documentStart)
  await page.keyboard.type('// mine\n')
  await expect(unsavedTab(page, 'notes.txt')).toBeVisible()

  await renameInTree(page, 'notes.txt', 'main.ts')

  await expect(unsavedTab(page, 'main.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(fileTab(page, 'notes.txt')).toHaveCount(0)
  await expect(lines(page, 'main.ts')).toHaveText(['// mine', 'const a = 1', ''])
  await expect(page.getByTestId('breadcrumb')).toHaveText('src › main.ts')
  await expect(page.getByTestId('file-language')).toHaveText('TypeScript')
  await expect(cursor(page)).toHaveText('Zeile 2, Spalte 1')
  // The highlighting of the new ending applies to the same view.
  await expect(code(page, 'main.ts').getByText('const', { exact: true })).toHaveCSS('color', purple)

  await renameInTree(page, 'src', 'lib')

  await expect(page.getByTestId('breadcrumb')).toHaveText('lib › main.ts')
  await letTheWatcherLook(page)
  await expect(notice(page)).toHaveCount(0)
  await code(page, 'main.ts').focus()
  await page.keyboard.type('x')
  await page.keyboard.press('ControlOrMeta+s')
  const saved = join(root, 'lib/main.ts')
  await expect
    .poll(() => existsSync(saved) && readFileSync(saved, 'utf8'))
    .toBe('// mine\nxconst a = 1\n')
  expect(existsSync(join(root, 'src'))).toBe(false)
  // Undo reaches back to before the renames, however many steps the typing made.
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+z')
    await expect(lines(page, 'main.ts')).toHaveText(['const a = 1', ''], { timeout: 200 })
  }).toPass()
  expect(errors).toEqual([])
})

test('keeps ⌘S and ⌘W away from the files behind the project chooser', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'a\n' })
  await dirty(page, root, 'a.ts', 'x')

  await page.getByRole('button', { name: 'Projektauswahl anzeigen' }).click()
  const chooser = page.getByRole('dialog', { name: 'Projektauswahl' })
  await expect(chooser.getByRole('searchbox')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+s')
  await menuItem(app, 'close-file-tab')
  await letTheWatcherLook(page)

  expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('a\n')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await chooser.getByRole('button', { name: 'Zurück zu den Projekten' }).click()
  await expect(unsavedTab(page, 'a.ts')).toBeVisible()

  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(join(root, 'a.ts'), 'utf8')).toBe('xa\n')
  expect(errors).toEqual([])
})

test('tells tabs of the same name apart, and shows that more tabs exist than fit (IDE-196)', async ({
  endurance,
}) => {
  const { page } = endurance
  const files: Record<string, string> = { 'a/index.ts': 'a\n', 'b/index.ts': 'b\n', 'lone.ts': 'l\n' }
  for (let each = 0; each < 40; each++) files[`many/file-with-a-longer-name-${each}.ts`] = `${each}\n`
  const root = await projectWith(endurance, files)
  const tablist = page.getByRole('tablist', { name: 'Offene Dateien' })

  // Before a file is open, the editor says what to press.
  const keys = page.getByTestId('empty-editor-keys')
  await expect(keys).toContainText('Datei suchen…')
  await expect(keys).toContainText(process.platform === 'darwin' ? '⌘P' : 'Strg+P')
  await expect(keys).toContainText('Im Projekt suchen…')

  await open(page, root, 'a/index.ts')
  await expect(keys).toHaveCount(0)
  await open(page, root, 'b/index.ts')
  await open(page, root, 'lone.ts')

  // The same name carries the folder; a name of its own does not, and nothing fills the strip yet.
  await expect(tablist.getByRole('tab', { name: 'index.ts a', exact: true })).toBeVisible()
  await expect(tablist.getByRole('tab', { name: 'index.ts b', exact: true })).toBeVisible()
  await expect(tablist.getByRole('tab', { name: 'lone.ts', exact: true })).toBeVisible()
  await expect(page.getByTestId('tabs-more-before')).toHaveCount(0)
  await expect(page.getByTestId('tabs-more-after')).toHaveCount(0)

  // The active tab stays in sight, so the tabs that went out of the strip are the ones before it.
  for (let each = 0; each < 40; each++) await openFile(page, root, `many/file-with-a-longer-name-${each}.ts`)
  await expect(page.getByTestId('tabs-more-before')).toBeVisible()
  await expect(page.getByTestId('tabs-more-after')).toHaveCount(0)

  // Back at the first tab, the others lie behind the right edge.
  await tablist.evaluate((strip) => strip.scrollTo({ left: 0 }))
  await expect(page.getByTestId('tabs-more-before')).toHaveCount(0)
  await expect(page.getByTestId('tabs-more-after')).toBeVisible()
})
