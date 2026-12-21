// What the TypeScript server brings to the editor beyond errors (IDE-39): completion with
// auto-import, info on hover, going to a definition, the list of usages and renaming across
// files. The real vtsls runs, on a small project that has the same shape in every test.
import type { Locator, Page } from '@playwright/test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { shortcut } from './platform'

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
async function goTo(
  page: Page,
  root: string,
  name: string,
  line: number,
  column: number,
): Promise<void> {
  await page.evaluate(
    ([projectRoot, path, place]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores
        .get('editor')
        .showFile(project.id, path, { line: place[0], column: place[1], length: 0 })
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

const counterTs = [
  'export interface Counter {',
  '  label: string',
  '  total: number',
  '}',
  '',
  '/**',
  ' * Formats a number. See [the docs](https://example.com/docs).',
  ' * <img src="https://example.com/track.png" onerror="alert(1)"> <script>alert(2)</script>',
  ' */',
  'export function formatCount(count: number): string {',
  '  return String(count)',
  '}',
  '',
  'export function useCounter(): Counter {',
  "  return { label: 'n', total: 0 }",
  '}',
  '',
].join('\n')

const reportTs = [
  "import { formatCount, useCounter } from '../counter'",
  '',
  'export const counter = useCounter()',
  'export const text = formatCount(counter.total)',
  '',
].join('\n')

const mainTs = [
  "import { counter, text } from './views/report'",
  '',
  'console.log(text, counter.label)',
  '',
].join('\n')

const project: Record<string, string> = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext' },
  }),
  'src/counter.ts': counterTs,
  'src/views/report.ts': reportTs,
  'src/main.ts': mainTs,
}

/** A project with a TypeScript configuration and the files above, which a test can change. */
async function projectWith(
  endurance: Endurance,
  files: Record<string, string> = {},
  name = 'demo',
): Promise<string> {
  const [root = ''] = await endurance.openProjects(name)
  for (const [file, content] of Object.entries({ ...project, ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const code = (page: Page, name: string): Locator => page.getByRole('textbox', { name, exact: true })
const errorsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-error')
const notice = (page: Page): Locator => page.getByTestId('code-notice')

/** Opens a file with an error in it, and waits until the server has told: it is underlined. */
async function openWithServer(page: Page, root: string, name: string): Promise<void> {
  await openFile(page, root, name)
  await expect(errorsUnderlined(page, name.slice(name.lastIndexOf('/') + 1))).toHaveCount(1, {
    timeout: 30_000,
  })
}

/** The middle of a word in a line of the editor, where the mouse goes. */
async function pointAt(
  page: Page,
  lineText: string,
  word: string,
): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(
    ([text = '', target = '']) => {
      const line = [...document.querySelectorAll('.cm-line')].find(
        (each) => each.textContent === text,
      )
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

/**
 * CodeMirror ignores Enter for 75 ms after the list opened, so that the key of someone who is
 * typing quickly does not take a choice by accident.
 */
const acceptable = (page: Page): Promise<void> => page.waitForTimeout(200)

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

test.describe('completion', () => {
  test('offers exactly the members of an object, and puts the choice in place of the dot', async ({
    endurance,
  }) => {
    const { page, errors } = endurance
    const root = await projectWith(endurance, {
      'src/draft.ts':
        "import { useCounter } from './counter'\n\nconst bad: number = 'x'\nconst counter = useCounter()\ncounter\n",
    })
    await openWithServer(page, root, 'src/draft.ts')
    await goTo(page, root, 'src/draft.ts', 5, 8)

    await page.keyboard.type('.')

    const labels = page.locator('.cm-tooltip-autocomplete .cm-completionLabel')
    await expect(labels).toHaveText(['label', 'total'])
    await acceptable(page)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')

    await expect
      .poll(() => textInEditor(page, root, 'src/draft.ts'))
      .toBe(
        "import { useCounter } from './counter'\n\nconst bad: number = 'x'\nconst counter = useCounter()\ncounter.total\n",
      )
    expect(errors).toEqual([])
  })

  test('imports what is chosen when it is not imported yet, in one step with its name', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance, {
      'src/draft.ts': "import { useCounter } from './counter'\n\nconsole.log(useCounter)\nformatC\n",
    })
    await openWithServer(page, root, 'src/draft.ts')
    await goTo(page, root, 'src/draft.ts', 4, 8)

    await page.keyboard.type('o')

    const first = page.locator('.cm-tooltip-autocomplete li').first()
    await expect(first.locator('.cm-completionLabel')).toHaveText('formatCount')
    await expect(first.locator('.cm-completionDetail')).toHaveText('./counter')
    await acceptable(page)
    await page.keyboard.press('Enter')

    await expect
      .poll(() => textInEditor(page, root, 'src/draft.ts'))
      .toBe(
        "import { formatCount, useCounter } from './counter'\n\nconsole.log(useCounter)\nformatCount\n",
      )
    // One step for the name and the import.
    await page.keyboard.press('ControlOrMeta+z')
    await expect
      .poll(() => textInEditor(page, root, 'src/draft.ts'))
      .toBe("import { useCounter } from './counter'\n\nconsole.log(useCounter)\nformatCo\n")
  })

  test('leaves nothing behind when another file comes to the front while it is still asking', async ({
    endurance,
  }) => {
    const { page, errors } = endurance
    const root = await projectWith(endurance, {
      'src/draft.ts': "const bad: number = 'x'\nconst counter = 1\ncounter\n",
      'notes.md': '# Notes\n',
    })
    await openWithServer(page, root, 'src/draft.ts')
    await goTo(page, root, 'src/draft.ts', 3, 8)

    // Typing starts a request, and CodeMirror waits a moment before it sends it. A file without
    // a server has no completion to take over from it.
    await page.keyboard.type('// unsaved ')
    await openFile(page, root, 'notes.md')
    await expect(page.getByTestId('breadcrumb')).toHaveText('notes.md')
    await page.waitForTimeout(500)
    expect(errors).toEqual([])

    // The same when there is no file to show at all: one that is gone, or still loading.
    await openFile(page, root, 'src/draft.ts')
    await goTo(page, root, 'src/draft.ts', 3, 8)
    await page.keyboard.type('unsaved ')
    await openFile(page, root, 'src/gone.ts')
    await expect(page.getByTestId('breadcrumb')).toHaveText('src › gone.ts')
    await page.waitForTimeout(500)
    expect(errors).toEqual([])
  })

  test('sets its list and the documentation next to it in the size of the code', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance, {
      'src/draft.ts': "import { formatCount } from './counter'\n\nformatCount\nconst bad: number = 'x'\n",
    })
    await openWithServer(page, root, 'src/draft.ts')
    await goTo(page, root, 'src/draft.ts', 3, 12)

    await page.keyboard.press('Control+Space')

    await expect(page.locator('.cm-completionInfo')).toContainText('Formats a number.', {
      timeout: 15_000,
    })
    const sizes = await page.evaluate(() => {
      const size = (selector: string): number =>
        parseFloat(getComputedStyle(document.querySelector(selector) as Element).fontSize)
      return {
        code: size('.cm-content'),
        list: size('.cm-tooltip-autocomplete li'),
        info: size('.cm-completionInfo'),
      }
    })
    expect(sizes.list).toBeGreaterThanOrEqual(sizes.code)
    expect(sizes.info).toBeGreaterThanOrEqual(sizes.code)
  })
})

test.describe('info on hover', () => {
  test('shows the type, in the size of the code', async ({ endurance }) => {
    const { page, errors } = endurance
    const root = await projectWith(endurance, {
      'src/views/report.ts': `${reportTs}const bad: number = 'x'\n`,
    })
    await openWithServer(page, root, 'src/views/report.ts')

    const point = await pointAt(page, 'export const counter = useCounter()', 'counter')
    await page.mouse.move(point.x, point.y)

    const tooltip = page.locator('.cm-lsp-hover-tooltip')
    await expect(tooltip).toContainText('const counter: Counter', { timeout: 15_000 })
    const sizes = await page.evaluate(() => ({
      code: parseFloat(getComputedStyle(document.querySelector('.cm-content') as Element).fontSize),
      tip: parseFloat(
        getComputedStyle(document.querySelector('.cm-lsp-hover-tooltip') as Element).fontSize,
      ),
    }))
    expect(sizes.tip).toBeGreaterThanOrEqual(sizes.code)
    expect(errors).toEqual([])
  })

  test('shows what the documentation says, but nothing in it that runs, loads or can be clicked', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance, {
      'src/views/report.ts': `${reportTs}const bad: number = 'x'\n`,
    })
    await openWithServer(page, root, 'src/views/report.ts')

    const point = await pointAt(page, 'export const text = formatCount(counter.total)', 'formatCount')
    await page.mouse.move(point.x, point.y)

    const tooltip = page.locator('.cm-lsp-hover-tooltip')
    await expect(tooltip).toContainText('Formats a number. See', { timeout: 15_000 })
    // The link keeps its words.
    await expect(tooltip.locator('.cm-lsp-link')).toHaveText('the docs')
    await expect(tooltip.locator('a, img, script, iframe, [href], [src], [onerror]')).toHaveCount(0)
  })
})

test.describe('going to a definition', () => {
  test('goes into files that are not open, with ⌘B and with ⌘-click, onto the name', async ({
    endurance,
  }) => {
    const { page, errors } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/main.ts')
    await goTo(page, root, 'src/main.ts', 3, 22)

    // 1. From a use of a name that an import brings: to where it is declared, in a file that
    // was not open. The server may still be loading, so the key is pressed until it answers.
    await expect(async () => {
      await page.keyboard.press('ControlOrMeta+b')
      await expectCursor(
        page,
        'src › views › report.ts',
        3,
        14,
        'export const counter = useCounter()',
      )
    }).toPass({ timeout: 30_000 })

    // 2. From a call to a function, in another file: onto the name, not onto the `export`.
    await goTo(page, root, 'src/views/report.ts', 3, 25)
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(page, 'src › counter.ts', 14, 17, 'export function useCounter(): Counter {')

    // 3. A function with documentation.
    await goTo(page, root, 'src/views/report.ts', 4, 22)
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(
      page,
      'src › counter.ts',
      10,
      17,
      'export function formatCount(count: number): string {',
    )

    // 4. A type, in the same file.
    await goTo(page, root, 'src/counter.ts', 14, 33)
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(page, 'src › counter.ts', 1, 18, 'export interface Counter {')

    // 5. ⌘-click on a property: the name is underlined while ⌘ is held.
    await goTo(page, root, 'src/main.ts', 1, 1)
    const point = await pointAt(page, 'console.log(text, counter.label)', 'label')
    await page.keyboard.down('ControlOrMeta')
    await page.mouse.move(point.x, point.y)
    await expect(page.locator('.cm-definition-link')).toHaveText('label')
    await page.mouse.click(point.x, point.y)
    await page.keyboard.up('ControlOrMeta')
    await expectCursor(page, 'src › counter.ts', 2, 3, '  label: string')
    await expect(page.locator('.cm-definition-link')).toHaveCount(0)

    // 6. From an import: the same place as from a use.
    await goTo(page, root, 'src/main.ts', 1, 10)
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(
      page,
      'src › views › report.ts',
      3,
      14,
      'export const counter = useCounter()',
    )
    expect(errors).toEqual([])
  })

  test('says so when it lies outside of the project, and stays where it is when there is none', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/counter.ts')
    await goTo(page, root, 'src/counter.ts', 11, 10)

    // `String` is declared in the TypeScript library, which is not part of the project.
    await expect(async () => {
      await page.keyboard.press('ControlOrMeta+b')
      await expect(notice(page)).toContainText('Die Definition liegt außerhalb des Projekts', {
        timeout: 2000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(page.getByTestId('breadcrumb')).toHaveText('src › counter.ts')

    // A place without a name.
    await goTo(page, root, 'src/counter.ts', 5, 1)
    await page.keyboard.press('ControlOrMeta+b')
    await expect(notice(page)).toContainText('Keine Definition gefunden.')
    await expectCursor(page, 'src › counter.ts', 5, 1, '')
  })
})

test.describe('going back after a definition (IDE-196)', () => {
  test('returns to the place of each jump, the last first, with ⌥⌘← or Alt+←', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    const back = process.platform === 'darwin' ? 'Alt+Meta+ArrowLeft' : 'Alt+ArrowLeft'
    await openFile(page, root, 'src/main.ts')
    await goTo(page, root, 'src/main.ts', 3, 22)

    // Nothing to go back to yet.
    await page.keyboard.press(back)
    await expect(notice(page)).toContainText('Keine frühere Position')

    // Two jumps, into one file after the other.
    await expect(async () => {
      await page.keyboard.press('ControlOrMeta+b')
      await expectCursor(page, 'src › views › report.ts', 3, 14, 'export const counter = useCounter()')
    }).toPass({ timeout: 30_000 })
    await goTo(page, root, 'src/views/report.ts', 3, 25)
    await page.keyboard.press('ControlOrMeta+b')
    await expectCursor(page, 'src › counter.ts', 14, 17, 'export function useCounter(): Counter {')

    // Back: first to where the second jump started, then to where the first one did.
    await page.keyboard.press(back)
    await expectCursor(page, 'src › views › report.ts', 3, 25, 'export const counter = useCounter()')
    await page.keyboard.press(back)
    await expectCursor(page, 'src › main.ts', 3, 22, 'console.log(text, counter.label)')
  })
})

test.describe('usages', () => {
  test('are listed in the sidebar like the search results, and open at their line', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/counter.ts')
    await goTo(page, root, 'src/counter.ts', 14, 20)

    await expect(async () => {
      await page.keyboard.press('Alt+F7')
      await expect(page.getByTestId('usages-summary')).toHaveText(
        '3 Verwendungen von „useCounter“ in 2 Dateien',
        { timeout: 3000 },
      )
    }).toPass({ timeout: 30_000 })

    const list = page.getByRole('region', { name: 'Verwendungen' })
    await expect(list.getByRole('heading')).toHaveText([/counter\.ts/, /report\.ts/])
    await expect(list.getByRole('button')).toHaveText([
      '14export function useCounter(): Counter {',
      "1import { formatCount, useCounter } from '../counter'",
      '3export const counter = useCounter()',
    ])
    await expect(page.getByRole('button', { name: 'Verwendungen', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    )

    await list.getByRole('button', { name: /^Zeile 3:/ }).click()
    await expectCursor(
      page,
      'src › views › report.ts',
      3,
      24,
      'export const counter = useCounter()',
    )
  })
})

test.describe('renaming', () => {
  /** ⇧F6, the new name, Enter. */
  async function rename(page: Page, to: string): Promise<void> {
    await page.keyboard.press('Shift+F6')
    const input = page.getByRole('textbox', { name: 'Neuer Name' })
    await expect(input).toBeFocused()
    await page.keyboard.type(to)
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    // Files that are not open are named in a question first (IDE-192).
    const proceed = page.getByRole('dialog').getByRole('button', { name: 'Umbenennen', exact: true })
    await expect(proceed.or(notice(page))).toBeVisible({ timeout: 60_000 })
    if (await proceed.isVisible()) await proceed.click()
  }

  /**
   * Renames once, and waits for the answer: the server may still be loading the project, and the
   * request waits for it. Asking again would start a second rename of the same name.
   */
  async function renameWhenReady(page: Page, to: string, expected: string | RegExp): Promise<void> {
    await rename(page, to)
    await expect(notice(page)).toContainText(expected, { timeout: 30_000 })
  }

  test('from the declaration, in files that are open and in files that are not', async ({
    endurance,
  }) => {
    const { page, errors } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/counter.ts')
    await goTo(page, root, 'src/counter.ts', 14, 20)

    // The input stands at the word, filled with it. Escape leaves everything as it is.
    await page.keyboard.press('Shift+F6')
    const input = page.getByRole('textbox', { name: 'Neuer Name' })
    await expect(input).toHaveValue('useCounter')
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)

    await renameWhenReady(page, 'makeCounter', 'wurde in 2 Dateien zu „makeCounter“ umbenannt')

    await expect(notice(page)).toContainText(
      shortcut('„useCounter“ wurde in 2 Dateien zu „makeCounter“ umbenannt. Geöffnete Dateien sind noch nicht gespeichert (⌘S).'),
    )
    // The open file changed in the editor and not on disk; the closed one on disk.
    expect(await textInEditor(page, root, 'src/counter.ts')).toBe(
      counterTs.replace('useCounter', 'makeCounter'),
    )
    expect(disk(root, 'src/counter.ts')).toBe(counterTs)
    expect(disk(root, 'src/views/report.ts')).toBe(reportTs.replaceAll('useCounter', 'makeCounter'))
    expect(disk(root, 'src/main.ts')).toBe(mainTs)

    // The change of the open file is a step of its history.
    await page.keyboard.press('ControlOrMeta+z')
    expect(await textInEditor(page, root, 'src/counter.ts')).toBe(counterTs)
    expect(errors).toEqual([])
  })

  test('from a use of an import, without an alias, into the file that declares it', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/views/report.ts')
    await goTo(page, root, 'src/views/report.ts', 4, 22)

    await renameWhenReady(page, 'formatTotal', 'wurde in 2 Dateien zu „formatTotal“ umbenannt')

    expect(await textInEditor(page, root, 'src/views/report.ts')).toBe(
      reportTs.replaceAll('formatCount', 'formatTotal'),
    )
    expect(disk(root, 'src/counter.ts')).toBe(counterTs.replace('formatCount', 'formatTotal'))
  })

  test('of an exported name, in a file that was never open', async ({ endurance }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/views/report.ts')
    await goTo(page, root, 'src/views/report.ts', 3, 15)

    await renameWhenReady(page, 'meter', 'wurde in 2 Dateien zu „meter“ umbenannt')

    expect(await textInEditor(page, root, 'src/views/report.ts')).toBe(
      reportTs.replace('const counter', 'const meter').replace('counter.total', 'meter.total'),
    )
    expect(disk(root, 'src/main.ts')).toBe(
      "import { meter, text } from './views/report'\n\nconsole.log(text, meter.label)\n",
    )
  })

  test('of a property, from a use of it, in its declaration and in the object that has it', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/main.ts')
    await goTo(page, root, 'src/main.ts', 3, 29)

    await renameWhenReady(page, 'name', 'wurde in 2 Dateien zu „name“ umbenannt')

    expect(await textInEditor(page, root, 'src/main.ts')).toBe(
      "import { counter, text } from './views/report'\n\nconsole.log(text, counter.name)\n",
    )
    expect(disk(root, 'src/counter.ts')).toBe(
      counterTs.replace('  label: string', '  name: string').replace("{ label: 'n'", "{ name: 'n'"),
    )
  })

  test('changes nothing at all when one file cannot be written', async ({ endurance }) => {
    const { page } = endurance
    const another = "import { useCounter } from './counter'\n\nexport const other = useCounter()\n"
    const root = await projectWith(endurance, { 'src/another.ts': another })
    // Written in the order of their paths: another.ts first, then views/report.ts, which fails.
    chmodSync(join(root, 'src/views/report.ts'), 0o444)
    await openFile(page, root, 'src/counter.ts')
    await goTo(page, root, 'src/counter.ts', 14, 20)

    await renameWhenReady(page, 'makeCounter', 'Die Umbenennung wurde abgebrochen')

    await expect(notice(page)).toContainText('„report.ts“ lässt sich nicht schreiben.')
    expect(disk(root, 'src/another.ts')).toBe(another)
    expect(disk(root, 'src/views/report.ts')).toBe(reportTs)
    expect(await textInEditor(page, root, 'src/counter.ts')).toBe(counterTs)
  })

  test('says why the server cannot, and changes nothing, for a name of the library', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await projectWith(endurance)
    await openFile(page, root, 'src/counter.ts')
    await goTo(page, root, 'src/counter.ts', 11, 10)

    await renameWhenReady(page, 'Text', 'Umbenennen nicht möglich')

    expect(await textInEditor(page, root, 'src/counter.ts')).toBe(counterTs)
    expect(disk(root, 'src/views/report.ts')).toBe(reportTs)
  })
})
