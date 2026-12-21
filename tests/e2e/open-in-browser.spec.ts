import type { Locator, Page } from '@playwright/test'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { openedUrls, stubOpenExternal } from './path-support'
import { showInFileManager } from './platform'

test.beforeEach(async ({ endurance }) => {
  await stubOpenExternal(endurance.app)
})

const tree = (page: Page): Locator => page.getByRole('tree')
const row = (page: Page, name: string): Locator =>
  tree(page).getByRole('treeitem', { name, exact: true })
const menu = (page: Page): Locator => page.getByRole('menu')
const menuItem = (page: Page, name: string): Locator =>
  menu(page).getByRole('menuitem', { name, exact: true })
/** By the text, because an unsaved tab adds "(nicht gespeichert)" to its name. */
const fileTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab').filter({ hasText: name })

const page1 = '<!doctype html><title>report</title><p>saved</p>\n'

/**
 * Opens a project with pages, odd names, a folder called like a page and a link out of the
 * project, and expands its folder "docs".
 */
async function open(endurance: Endurance): Promise<string> {
  const { page } = endurance
  const root = endurance.createFolder('site')
  const files: Record<string, string> = {
    'docs/report.html': page1,
    'docs/a b#1?.htm': page1,
    'docs/Ärger.html': page1,
    'docs/notes.txt': 'notes\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  mkdirSync(join(root, 'docs/site.html'))
  const secret = join(endurance.createFolder('elsewhere'), 'secret.html')
  writeFileSync(secret, 'secret')
  symlinkSync(secret, join(root, 'docs/out.html'))
  await endurance.chooseInDialog([root])
  await page.getByRole('button', { name: 'Ordner öffnen …' }).click()
  await expect(tree(page)).toBeVisible()
  await row(page, 'docs').click()
  await expect(row(page, 'report.html')).toBeVisible()
  return root
}

test('opens an HTML file from the tree menu, and offers it for nothing else', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await open(endurance)

  await row(page, 'report.html').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'Öffnen',
    /Neue Datei/,
    /Neuer Ordner/,
    new RegExp(showInFileManager),
    /Pfad kopieren/,
    /Absoluten Pfad kopieren/,
    'Im Browser öffnen',
    /Umbenennen/,
    /Zu \.gitignore hinzufügen/,
    /In den Papierkorb legen/,
  ])
  await menuItem(page, 'Im Browser öffnen').click()
  await expect.poll(() => openedUrls(app)).toEqual([`file://${root}/docs/report.html`])
  await expect(row(page, 'report.html')).toBeFocused()

  // Spaces, umlauts, # and ? arrive in the path of the address, not as its parts.
  await row(page, 'a b#1?.htm').click({ button: 'right' })
  await menuItem(page, 'Im Browser öffnen').click()
  await row(page, 'Ärger.html').click({ button: 'right' })
  await menuItem(page, 'Im Browser öffnen').click()
  await expect
    .poll(() => openedUrls(app))
    .toEqual([
      `file://${root}/docs/report.html`,
      `file://${root}/docs/a%20b%231%3F.htm`,
      `file://${root}/docs/%C3%84rger.html`,
    ])

  // Other files, a folder that is called like a page, and a link out of the project: no entry.
  for (const name of ['notes.txt', 'site.html', 'out.html', 'docs']) {
    // By path: the row of a link out of the project has a longer accessible name, and it is
    // marked as disabled, which Playwright does not click without force.
    await tree(page)
      .locator(`[data-path="${root}/docs/${name}"], [data-path="${root}/${name}"]`)
      .click({ button: 'right', force: true })
    await expect(menu(page)).toBeVisible()
    await expect(menuItem(page, 'Im Browser öffnen')).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  expect(await openedUrls(app)).toHaveLength(3)
  expect(errors).toEqual([])
})

test('opens the saved file from the menu of its tab, not the unsaved text', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await open(endurance)
  const path = join(root, 'docs/report.html')

  await row(page, 'report.html').click()
  await expect(fileTab(page, 'report.html')).toHaveAttribute('aria-selected', 'true')
  await page.locator('.code-view .cm-content').click()
  await page.keyboard.type('UNSAVED')
  await expect(fileTab(page, 'report.html')).toContainText('(nicht gespeichert)')

  await fileTab(page, 'report.html').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'Schließen',
    'Andere schließen',
    'Alle schließen',
    /Blame/,
    /^Pfad kopieren/,
    'Absoluten Pfad kopieren',
    'Im Browser öffnen',
  ])
  await menuItem(page, 'Im Browser öffnen').click()

  await expect.poll(() => openedUrls(app)).toEqual([`file://${root}/docs/report.html`])
  expect(readFileSync(path, 'utf8'), 'nothing was saved for it').toBe(page1)
  await expect(fileTab(page, 'report.html')).toContainText('(nicht gespeichert)')

  // A file that is no page has no such entry in its tab either.
  await row(page, 'notes.txt').click()
  await fileTab(page, 'notes.txt').click({ button: 'right' })
  await expect(menu(page)).toBeVisible()
  await expect(menuItem(page, 'Im Browser öffnen')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

/**
 * The answer to a click on a file that is gone: above the editor, where the click was, and said
 * by the announcer (IDE-195).
 */
const missingAlert = (page: Page): Locator =>
  page
    .getByTestId('area-editor')
    .getByTestId('files-error')
    .filter({ hasText: /„report\.html“ ist nicht mehr da\./ })

test('says so when the file is gone, and opens nothing', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await open(endurance)

  await row(page, 'report.html').click()
  await expect(fileTab(page, 'report.html')).toHaveAttribute('aria-selected', 'true')
  rmSync(join(root, 'docs/report.html'))

  await fileTab(page, 'report.html').click({ button: 'right' })
  await menuItem(page, 'Im Browser öffnen').click()

  // The open tab may announce that the file is gone as well; this alert is the answer to the click.
  await expect(missingAlert(page)).toHaveCount(1)
  expect(await openedUrls(app)).toEqual([])
  expect(errors).toEqual([])
})

const browserButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Im Browser öffnen', exact: true })

test('opens the file in front from the button in the header of the editor', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await open(endurance)
  const path = join(root, 'docs/report.html')

  // No page in front: no button.
  await row(page, 'notes.txt').click()
  await expect(page.getByTestId('breadcrumb')).toHaveText('docs › notes.txt')
  await expect(browserButton(page)).toHaveCount(0)

  await row(page, 'report.html').click()
  await expect(page.getByTestId('breadcrumb')).toHaveText('docs › report.html')
  await expect(browserButton(page)).toBeVisible()
  await expect(browserButton(page)).toHaveAttribute('title', 'Im Browser öffnen')
  expect((await page.getByTestId('breadcrumb').boundingBox())?.height).toBe(28)

  // The saved file opens, not the unsaved text.
  await page.locator('.code-view .cm-content').click()
  await page.keyboard.type('UNSAVED')
  await expect(fileTab(page, 'report.html')).toContainText('(nicht gespeichert)')
  await browserButton(page).click()
  await expect.poll(() => openedUrls(app)).toEqual([`file://${root}/docs/report.html`])
  expect(readFileSync(path, 'utf8'), 'nothing was saved for it').toBe(page1)
  await expect(fileTab(page, 'report.html')).toContainText('(nicht gespeichert)')

  // With the keyboard.
  await browserButton(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => openedUrls(app)).toHaveLength(2)

  // A page whose name has odd characters, and then a file that is no page again.
  await row(page, 'a b#1?.htm').click()
  await browserButton(page).click()
  await expect
    .poll(() => openedUrls(app))
    .toEqual([
      `file://${root}/docs/report.html`,
      `file://${root}/docs/report.html`,
      `file://${root}/docs/a%20b%231%3F.htm`,
    ])
  await row(page, 'notes.txt').click()
  await expect(browserButton(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the button says so when the file is gone, and opens nothing', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await open(endurance)

  await row(page, 'report.html').click()
  await expect(browserButton(page)).toBeVisible()
  rmSync(join(root, 'docs/report.html'))
  await browserButton(page).click()

  // The open tab may announce that the file is gone as well; this alert is the answer to the click.
  await expect(missingAlert(page)).toHaveCount(1)
  expect(await openedUrls(app)).toEqual([])
  expect(errors).toEqual([])
})
