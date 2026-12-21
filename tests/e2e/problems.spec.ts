// The problem list and the count in the status bar: what the real vtsls reports for the files of
// a project, listed by file, to jump to, per project. vtsls reports type errors as errors and
// unused code as hints, so there is no warning to be had from it: warnings are in the unit tests.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Endurance } from './harness'

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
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

/** Gives a project that is open a TypeScript configuration, and these files. */
function fill(root: string, files: Record<string, string>): void {
  const all = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022' } }),
    ...files,
  }
  for (const [file, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
}

async function projectWith(endurance: Endurance, files: Record<string, string>): Promise<string> {
  const [root = ''] = await endurance.openProjects('demo')
  fill(root, files)
  return root
}

const typeMismatch = "Type 'string' is not assignable to type 'number'."
const wrongNumber = "export const x: number = 'a'\n"

const rail = (page: Page): Locator =>
  page.getByTestId('area-tool-rail').getByRole('button', { name: 'Probleme', exact: true })
const pane = (page: Page): Locator => page.getByRole('region', { name: 'Probleme im Projekt' })
const entries = (page: Page): Locator => pane(page).getByTestId('problem')
const files = (page: Page): Locator => pane(page).getByTestId('problem-file')
const count = (page: Page): Locator => page.getByTestId('problem-count')
const code = (page: Page, name: string): Locator => page.getByRole('textbox', { name, exact: true })
const cursor = (page: Page): Locator => page.getByTestId('cursor-position')
const selectedText = (page: Page): Promise<string> =>
  page.evaluate(() => window.getSelection()?.toString() ?? '')

const closeTab = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('close-file-tab')?.click())

const slow = { timeout: 30_000 }

test('lists an error with its place, jumps to it, and counts it until it is fixed', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'src/a.ts': `export const ok = 1\n${wrongNumber}` })
  await expect(count(page)).toHaveCount(0)
  await expect(rail(page)).not.toHaveAttribute('aria-current', 'true')

  await openFile(page, root, 'src/a.ts')
  await expect(count(page)).toHaveText('1 Fehler', slow)

  // The count opens the list.
  await count(page).click()
  await expect(rail(page)).toHaveAttribute('aria-current', 'true')
  await expect(pane(page)).toBeVisible()
  await expect(files(page)).toHaveCount(1)
  await expect(files(page)).toContainText('a.ts')
  await expect(files(page)).toContainText('src')
  await expect(entries(page)).toHaveCount(1)
  await expect(entries(page)).toContainText(typeMismatch)
  await expect(entries(page)).toContainText('2:14 · ts 2322')
  await expect(entries(page)).toHaveAttribute('data-severity', 'error')
  await expect(entries(page)).toHaveAccessibleName(`Fehler, Zeile 2, Spalte 14: ${typeMismatch} (ts 2322)`)
  await expect(pane(page).getByTestId('problem-summary')).toHaveText('1 Fehler in 1 Datei')
  // The list says what it is made of.
  await expect(pane(page)).toContainText('Nur Dateien, die geöffnet waren oder der Server kennt')

  // The cursor is at the start, and goes to the error, which is selected.
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 1')
  await entries(page).click()
  await expect(cursor(page)).toHaveText('Zeile 2, Spalte 14')
  expect(await selectedText(page)).toBe('x')

  // Fixed: the count and the list follow.
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('export const x: number = 1\n')
  await expect(count(page)).toHaveText('Keine Fehler', slow)
  await expect(entries(page)).toHaveCount(0)
  await expect(pane(page).getByTestId('problem-empty')).toHaveText('Keine Fehler gemeldet.')
  expect(errors).toEqual([])
})

test('does not say "no errors" before a language server has looked (IDE-198)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'src/ok.ts': 'export const ok = 1\n' })

  await rail(page).click()
  await expect(pane(page).getByTestId('problem-empty')).toHaveText(
    'Noch nicht geprüft: Es läuft gerade kein Sprachserver.',
  )

  await openFile(page, root, 'src/ok.ts')
  await expect(pane(page).getByTestId('problem-empty')).toHaveText('Keine Fehler gemeldet.', slow)
  expect(errors).toEqual([])
})

test('lists the files that were open, moves by keyboard, and forgets a file with its tab', async ({
  endurance,
}) => {
  const { page, app, errors } = endurance
  const root = await projectWith(endurance, {
    'a.ts': `export const ok = 1\n${wrongNumber}`,
    'b.ts': 'export const y: string = 5\n',
  })
  await openFile(page, root, 'a.ts')
  await expect(count(page)).toHaveText('1 Fehler', slow)
  await openFile(page, root, 'b.ts')
  // a.ts is not in front any more, and the server let go of it: what it said is still listed.
  await expect(count(page)).toHaveText('2 Fehler', slow)
  await rail(page).click()
  await expect(files(page)).toHaveCount(2)
  await expect(files(page).nth(0)).toContainText('a.ts')
  await expect(files(page).nth(0)).toContainText('zuletzt')
  await expect(files(page).nth(1)).toContainText('b.ts')
  await expect(files(page).nth(1)).not.toContainText('zuletzt')

  // Arrow keys move between the entries, Escape and the up arrow at the top go to the filter.
  await entries(page).first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(entries(page).nth(1)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(entries(page).nth(0)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(pane(page).getByTestId('problem-filter-all')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(entries(page).nth(0)).toBeFocused()

  // Enter opens the file of the entry at the place of the error.
  await page.keyboard.press('Enter')
  await expect(code(page, 'a.ts')).toBeVisible()
  await expect(cursor(page)).toHaveText('Zeile 2, Spalte 14')

  // Once the tab of a file is closed, it is not what the user works with any more. The list
  // keeps b.ts, which has a tab, and forgets a.ts.
  await closeTab(app)
  await expect(code(page, 'b.ts')).toBeVisible()
  await expect(count(page)).toHaveText('1 Fehler', slow)
  await expect(files(page)).toHaveCount(1)
  await expect(files(page)).toContainText('b.ts')
  expect(errors).toEqual([])
})

test('shows only the problems of its own project', async ({ endurance }) => {
  const { page, errors } = endurance
  const [one = '', two = ''] = await endurance.openProjects('one', 'two')
  fill(one, { 'one.ts': wrongNumber })
  fill(two, { 'two.ts': `${wrongNumber}export const z: number = 'b'\n` })
  const tab = (name: string): Locator => page.getByRole('tab', { name, exact: true })

  await openFile(page, one, 'one.ts')
  await expect(count(page)).toHaveText('1 Fehler', slow)
  await rail(page).click()
  await expect(files(page)).toHaveCount(1)
  await expect(files(page)).toContainText('one.ts')

  // The other project has no server yet, so nothing is counted for it.
  await tab('two').click()
  await expect(count(page)).toHaveCount(0)
  await openFile(page, two, 'two.ts')
  await expect(count(page)).toHaveText('2 Fehler', slow)
  await rail(page).click()
  await expect(files(page)).toHaveCount(1)
  await expect(files(page)).toContainText('two.ts')
  await expect(entries(page)).toHaveCount(2)

  await tab('one').click()
  await expect(count(page)).toHaveText('1 Fehler')
  await expect(files(page)).toHaveCount(1)
  await expect(files(page)).toContainText('one.ts')
  await expect(entries(page)).toHaveCount(1)

  // A project that is closed takes its problems with it.
  await page.getByTitle('one schließen').click()
  await expect(count(page)).toHaveText('2 Fehler')
  expect(errors).toEqual([])
})

test('draws a long list only while it is shown, and not more than 1,000 entries (IDE-184)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'a.ts': 'export const ok = 1\n' })
  // What a language server would publish: 3 files with 500 errors each.
  await page.evaluate(
    ([projectRoot, folderUri]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s as unknown as {
        get(name: 'projects'): { projects: { id: string; root: string }[] }
        get(name: 'problems'): {
          report(id: string, server: string, uri: string, list: unknown, isOpen: boolean): void
        }
      }
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error('not open')
      for (const name of ['a', 'b', 'c']) {
        const diagnostics = Array.from({ length: 500 }, (_, line) => ({
          range: { start: { line, character: 0 }, end: { line, character: 1 } },
          severity: 1,
          message: `problem ${name}${line}`,
        }))
        stores.get('problems').report(project.id, 'typescript', `${folderUri}/${name}.ts`, diagnostics, true)
      }
    },
    [root, pathToFileURL(root).href] as const,
  )
  await expect(count(page)).toHaveText('1500 Fehler')

  // Not shown: nothing is drawn for it.
  expect(await page.getByTestId('problem').count()).toBe(0)

  await count(page).click()
  await expect(pane(page).getByTestId('problem-summary')).toHaveText('1500 Fehler in 3 Dateien')
  await expect(entries(page)).toHaveCount(1000)
  await expect(pane(page).getByTestId('problem-limited')).toBeVisible()

  // The keys reach the last one that is drawn.
  await entries(page).first().focus()
  await page.keyboard.press('End')
  await expect(entries(page).last()).toBeFocused()

  // Away from the list, it is not kept drawn.
  await page.getByTestId('area-tool-rail').getByRole('button', { name: 'Dateien', exact: true }).click()
  await expect.poll(() => page.getByTestId('problem').count()).toBe(0)
  expect(errors).toEqual([])
})
