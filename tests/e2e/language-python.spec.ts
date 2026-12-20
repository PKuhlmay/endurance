// The Python server (IDE-44) in the app: pyright starts with the first Python file, finds the
// virtual environment of the project, and brings errors, completion, info on hover, going to a
// definition, usages and renaming to the editor. The real pyright runs, on the small project of
// `tests/python-project.ts`, whose `.venv` is a real environment with one package in it.
import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { greeterPy, mainPy, writePythonProject } from '../python-project'
import { expect, test, type Endurance } from './harness'

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): {
    openFile(projectId: string, path: string): void
    showFile(
      projectId: string,
      path: string,
      position: { line: number; column: number; length: number },
    ): void
    bufferOf(projectId: string, path: string): object | undefined
    stateOfBuffer(buffer: object): { doc: { toString(): string } } | undefined
  }
}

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

/** Puts the cursor at a place, the way the search does when a hit is chosen. Counted from 1. */
async function goTo(page: Page, root: string, name: string, line: number, column: number): Promise<void> {
  await page.evaluate(
    ([projectRoot, path, place]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').showFile(project.id, path, { line: place[0], column: place[1], length: 0 })
    },
    [root, join(root, name), [line, column]] as const,
  )
  await expect(page.getByTestId('cursor-position')).toHaveText(`Zeile ${line}, Spalte ${column}`)
}

/** The text that the editor holds for an open file: not the file's, as long as it is unsaved. */
function textInEditor(page: Page, root: string, name: string): Promise<string | undefined> {
  return page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      const editor = stores.get('editor')
      const buffer = project ? editor.bufferOf(project.id, path) : undefined
      return buffer ? editor.stateOfBuffer(buffer)?.doc.toString() : undefined
    },
    [root, join(root, name)] as const,
  )
}

const disk = (root: string, name: string): string => readFileSync(join(root, name), 'utf8')

const code = (page: Page, name: string): Locator => page.getByRole('textbox', { name, exact: true })
const errorsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-error')
const notice = (page: Page): Locator => page.getByTestId('code-notice')

interface Process {
  pid: number
  command: string
}

/** What the app has started and not ended: its children, and theirs. */
function descendants(rootPid: number): Process[] {
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .flatMap((line): { pid: number; ppid: number; command: string }[] => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' }] : []
    })
  const found: Process[] = []
  const queue = [rootPid]
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const child of table.filter(({ ppid }) => ppid === parent)) {
      found.push({ pid: child.pid, command: child.command })
      queue.push(child.pid)
    }
  }
  return found
}

const pyrights = (endurance: Endurance): Process[] =>
  descendants(endurance.app.process().pid ?? 0).filter(({ command }) =>
    command.includes('pyright/langserver.index.js'),
  )

async function projectWith(endurance: Endurance, withEnvironment = true): Promise<string> {
  const [root = ''] = await endurance.openProjects('demo')
  writePythonProject(root, withEnvironment)
  return root
}

/** Opens `app/main.py` and waits until the server has told: its errors are underlined. */
async function openMain(page: Page, root: string): Promise<void> {
  await openFile(page, root, 'app/main.py')
  await expect(errorsUnderlined(page, 'main.py').first()).toBeVisible({ timeout: 60_000 })
}

/** The middle of a word in a line of the editor, where the mouse goes. */
async function pointAt(page: Page, lineText: string, word: string): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(
    ([text = '', target = '']) => {
      const line = [...document.querySelectorAll('.cm-line')].find((each) => each.textContent === text)
      if (!line) return null
      const from = (line.textContent ?? '').indexOf(target)
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      let seen = 0
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.textContent?.length ?? 0
        if (from < seen + length) {
          const range = document.createRange()
          const start = from - seen
          range.setStart(node, start)
          range.setEnd(node, Math.min(start + target.length, length))
          const box = range.getBoundingClientRect()
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        }
        seen += length
      }
      return null
    },
    [lineText, word],
  )
  if (!point) throw new Error(`No "${word}" in a line "${lineText}"`)
  return point
}

/** Where the cursor is, in which file, and what is in its line. */
async function expectCursor(
  page: Page,
  file: string,
  line: number,
  column: number,
  lineText: string,
): Promise<void> {
  await expect(page.getByTestId('breadcrumb')).toHaveText(file)
  await expect(page.getByTestId('cursor-position')).toHaveText(`Zeile ${line}, Spalte ${column}`)
  await expect(page.locator('.cm-activeLine')).toHaveText(lineText)
}

test('starts with the first Python file, knows the packages of .venv, and ends with the project', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openFile(page, root, 'app/__init__.py')
  await expect(code(page, '__init__.py')).toBeVisible()

  await expect.poll(() => pyrights(endurance).length, { timeout: 30_000 }).toBe(1)
  await openMain(page, root)

  // `from fakelib import shout` is not underlined: the package is in the project's environment.
  await expect(errorsUnderlined(page, 'main.py')).toHaveText(['greeter.greet()', 'undefined_name', 'gr'], {
    timeout: 30_000,
  })
  await errorsUnderlined(page, 'main.py').nth(1).hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText('"undefined_name" is not defined')
  // It is the Python server alone: a Python file does not start vtsls.
  expect(descendants(endurance.app.process().pid ?? 0).filter(({ command }) => command.includes('vtsls.js'))).toHaveLength(0)

  await page.getByTitle('demo schließen').click()
  await expect.poll(() => pyrights(endurance).length, { timeout: 15_000 }).toBe(0)
  expect(errors).toEqual([])
})

test('underlines the import of a package that no environment of the project has', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, false)

  await openMain(page, root)

  await expect(errorsUnderlined(page, 'main.py')).toHaveText(
    ['fakelib', 'greeter.greet()', 'undefined_name', 'gr'],
    { timeout: 30_000 },
  )
  expect(errors).toEqual([])
})

test('completes the members of an object, and puts the choice in place of what is typed', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)
  await goTo(page, root, 'app/main.py', 10, 11)

  await page.keyboard.type('e')

  const labels = page.locator('.cm-tooltip-autocomplete .cm-completionLabel')
  await expect(labels.first()).toHaveText('greet', { timeout: 30_000 })
  await page.waitForTimeout(200)
  await page.keyboard.press('Enter')
  await expect.poll(() => textInEditor(page, root, 'app/main.py')).toBe(mainPy.replace('greeter.gr\n', 'greeter.greet\n'))
  expect(errors).toEqual([])
})

test('shows the signature on hover', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)

  const point = await pointAt(page, 'text = make_greeting("Grace")', 'make_greeting')
  await page.mouse.move(point.x, point.y)

  await expect(page.locator('.cm-lsp-hover-tooltip')).toContainText('def make_greeting(name: str) -> str', {
    timeout: 15_000,
  })
  expect(errors).toEqual([])
})

test('goes to a definition in another file with ⌘B, and into the environment', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)
  await goTo(page, root, 'app/main.py', 6, 10)

  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(page, 'app › greeter.py', 11, 5, 'def make_greeting(name: str) -> str:')
  }).toPass({ timeout: 30_000 })

  // `shout` is declared in a package of `.venv`, a file of the project's folder.
  await openFile(page, root, 'app/main.py')
  await goTo(page, root, 'app/main.py', 7, 9)
  await page.keyboard.press('ControlOrMeta+b')
  await expect(page.getByTestId('breadcrumb')).toContainText('fakelib › __init__.py')
  await expect(page.getByTestId('cursor-position')).toHaveText('Zeile 1, Spalte 5')
  await expect(page.locator('.cm-activeLine')).toHaveText('def shout(text: str) -> str:')
  expect(errors).toEqual([])
})

test('lists the usages of a function in the sidebar', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)
  await goTo(page, root, 'app/main.py', 6, 10)

  await expect(async () => {
    await page.keyboard.press('Alt+F7')
    await expect(page.getByTestId('usages-summary')).toHaveText(
      '4 Verwendungen von „make_greeting“ in 2 Dateien',
      { timeout: 3000 },
    )
  }).toPass({ timeout: 30_000 })
  const list = page.getByRole('region', { name: 'Verwendungen' })
  await expect(list.getByRole('heading')).toHaveText([/greeter\.py/, /main\.py/])
  expect(errors).toEqual([])
})

test('writes nothing into a file that is not open when the question is cancelled (IDE-192)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)
  await goTo(page, root, 'app/main.py', 6, 10)

  await page.keyboard.press('Shift+F6')
  const input = page.getByRole('textbox', { name: 'Neuer Name' })
  await expect(input).toHaveValue('make_greeting')
  await page.keyboard.type('compose_greeting')
  await page.keyboard.press('Enter')
  const question = page.getByRole('dialog')
  await expect(question).toContainText('umbenennen?', { timeout: 60_000 })

  await question.getByRole('button', { name: 'Abbrechen' }).click()

  await expect(question).toHaveCount(0)
  expect(disk(root, 'app/greeter.py')).toBe(greeterPy)
  expect(await textInEditor(page, root, 'app/main.py')).toBe(mainPy)
  await expect(notice(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('renames a function in the files that use it', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance)
  await openMain(page, root)
  await goTo(page, root, 'app/main.py', 6, 10)

  await page.keyboard.press('Shift+F6')
  const input = page.getByRole('textbox', { name: 'Neuer Name' })
  await expect(input).toHaveValue('make_greeting')
  await page.keyboard.type('compose_greeting')
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)

  // The file that is not open is named in a question first (IDE-192).
  const question = page.getByRole('dialog')
  await expect(question).toContainText('„make_greeting“ in „compose_greeting“ umbenennen?', {
    timeout: 60_000,
  })
  await expect(question.getByRole('listitem')).toHaveText([/greeter\.py \(\d+ Stellen?\)/])
  await question.getByRole('button', { name: 'Umbenennen', exact: true }).click()

  await expect(notice(page)).toContainText('wurde in 2 Dateien zu „compose_greeting“ umbenannt', {
    timeout: 30_000,
  })
  expect(await textInEditor(page, root, 'app/main.py')).toBe(mainPy.replaceAll('make_greeting', 'compose_greeting'))
  expect(disk(root, 'app/greeter.py')).toBe(greeterPy.replaceAll('make_greeting', 'compose_greeting'))
  expect(errors).toEqual([])
})
