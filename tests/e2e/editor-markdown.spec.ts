import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'
import { png } from './image-files'
import { documentEnd } from './platform'

declare global {
  // In the main process of the app under test.
  var openedLinks: string[]
}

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

async function projectWith(
  endurance: Endurance,
  files: Record<string, string | Buffer>,
): Promise<string> {
  const [root = ''] = await endurance.openProjects('demo')
  for (const [name, content] of Object.entries(files)) put(root, name, content)
  await expect(endurance.page.getByRole('tree')).toBeVisible()
  return root
}

/** Instead of the browser, which must never open in a test. */
const stubBrowser = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ shell }) => {
    globalThis.openedLinks = []
    shell.openExternal = async (url: string) => {
      globalThis.openedLinks.push(url)
    }
  })
const openedLinks = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => globalThis.openedLinks)

const fileTabs = (page: Page): Locator => page.getByRole('tablist', { name: 'Offene Dateien' })
const fileTab = (page: Page, name: string): Locator =>
  fileTabs(page).getByRole('tab', { name, exact: true })
const treeRow = (page: Page, name: string): Locator =>
  page.getByRole('tree').getByRole('treeitem', { name, exact: true })
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const viewSwitch = (page: Page): Locator => page.getByRole('group', { name: 'Ansicht' })
const switchButton = (page: Page, name: string): Locator =>
  viewSwitch(page).getByRole('button', { name, exact: true })
const preview = (page: Page): Locator => page.getByTestId('markdown-preview')
const article = (page: Page): Locator => preview(page).locator('article')
const scrollTop = (page: Page): Promise<number> =>
  preview(page).evaluate((element) => element.scrollTop)

async function openPreview(page: Page, name: string): Promise<void> {
  await treeRow(page, name).click()
  await expect(code(page, name)).toBeVisible()
  await switchButton(page, 'Vorschau').click()
  await expect(preview(page)).toBeVisible()
}

const sample = [
  '---',
  'title: Plan',
  'tags: [a, b]',
  '---',
  '',
  '# Der Plan',
  '',
  'Ein Absatz mit *Betonung*, **Gewicht**, `inline code` und einem [Link](https://example.com/docs).',
  '',
  '> Ein Zitat.',
  '',
  '- eins',
  '- zwei',
  '',
  '- [ ] offen',
  '- [x] erledigt',
  '',
  '| Name | Wert |',
  '|:-----|-----:|',
  '| a    | 1    |',
  '',
  '```ts',
  'const answer = 42',
  '```',
  '',
  '---',
  '',
  '## Zweiter Teil',
  '',
].join('\n')

test('offers the switch for Markdown files only, and opens them as text', async ({ endurance }) => {
  const { page, errors } = endurance
  await projectWith(endurance, {
    'a.md': '# A\n',
    'b.markdown': '# B\n',
    'c.ts': 'const c = 1\n',
    'd.mdx': '# D\n',
  })

  await treeRow(page, 'a.md').click()
  await expect(code(page, 'a.md')).toBeVisible()
  await expect(viewSwitch(page)).toBeVisible()
  await expect(switchButton(page, 'Text')).toHaveAttribute('aria-pressed', 'true')
  await expect(switchButton(page, 'Vorschau')).toHaveAttribute('aria-pressed', 'false')
  await expect(preview(page)).toHaveCount(0)

  await treeRow(page, 'b.markdown').click()
  await expect(code(page, 'b.markdown')).toBeVisible()
  await expect(switchButton(page, 'Vorschau')).toBeVisible()

  await treeRow(page, 'c.ts').click()
  await expect(code(page, 'c.ts')).toBeVisible()
  await expect(viewSwitch(page)).toHaveCount(0)
  await treeRow(page, 'd.mdx').click()
  await expect(viewSwitch(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('shows what Markdown says: headings, lists, tasks, tables, quotes, code, rules, YAML head', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await projectWith(endurance, { 'plan.md': sample })

  await openPreview(page, 'plan.md')

  await expect(switchButton(page, 'Vorschau')).toHaveAttribute('aria-pressed', 'true')
  await expect(code(page, 'plan.md')).toBeHidden()
  const text = article(page)
  await expect(text.locator('h1')).toHaveText('Der Plan')
  await expect(text.locator('h2')).toHaveText('Zweiter Teil')
  await expect(text.locator('p em')).toHaveText('Betonung')
  await expect(text.locator('p strong')).toHaveText('Gewicht')
  await expect(text.locator('blockquote')).toHaveText('Ein Zitat.')
  // One list: the blank line between the items does not end it.
  await expect(text.locator('ul > li')).toHaveText(['eins', 'zwei', 'offen', 'erledigt'])
  const boxes = text.locator('li.task-list-item input[type="checkbox"]')
  await expect(boxes).toHaveCount(2)
  await expect(boxes.nth(0)).not.toBeChecked()
  await expect(boxes.nth(1)).toBeChecked()
  await expect(boxes.nth(0)).toBeDisabled()
  await expect(text.locator('th')).toHaveText(['Name', 'Wert'])
  await expect(text.locator('td')).toHaveText(['a', '1'])
  await expect(text.locator('th').nth(1)).toHaveCSS('text-align', 'right')
  await expect(text.locator('pre code.language-ts')).toHaveText('const answer = 42')
  await expect(text.locator('hr')).toHaveCount(1)
  const head = text.locator('pre.front-matter')
  await expect(head).toHaveText('title: Plan\ntags: [a, b]')
  await expect(head).toHaveCSS('color', 'rgb(88, 97, 116)') // --color-text-muted

  // Plex Mono for code, at least 16 px for text, a limited line length.
  await expect(text.locator('p code')).toHaveCSS('font-family', /IBM Plex Mono/)
  await expect(text.locator('pre code')).toHaveCSS('font-family', /IBM Plex Mono/)
  const paragraph = text.locator('p').first()
  const size = await paragraph.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
  expect(size).toBeGreaterThanOrEqual(16)
  await expect(paragraph).toHaveCSS('font-family', /IBM Plex Sans/)
  expect((await text.boundingBox())?.width).toBeLessThanOrEqual(820)
  expect(errors).toEqual([])
})

test('takes its colors from the tokens, in the light and in the dark design', async ({
  endurance,
}) => {
  const { page } = endurance
  await projectWith(endurance, { 'plan.md': sample })
  await page.emulateMedia({ colorScheme: 'light' })
  await openPreview(page, 'plan.md')
  await expect(preview(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(article(page).locator('p').first()).toHaveCSS('color', 'rgb(27, 33, 48)')

  await page.emulateMedia({ colorScheme: 'dark' })
  const background = await preview(page).evaluate((element) => getComputedStyle(element).backgroundColor)
  const color = await article(page)
    .locator('p')
    .first()
    .evaluate((element) => getComputedStyle(element).color)
  expect(background).not.toBe('rgb(255, 255, 255)')
  expect(color).not.toBe('rgb(27, 33, 48)')
  // Dark ground, light text.
  const lightness = (value: string): number =>
    (value.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3
  expect(lightness(background)).toBeLessThan(lightness(color))
})

test('shows the current text of the tab, also unsaved, and ⌘S still saves the text', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = await projectWith(endurance, { 'plan.md': '# Plan\n\nAlt.\n' })
  const file = join(root, 'plan.md')
  await treeRow(page, 'plan.md').click()
  await code(page, 'plan.md').focus()
  await page.keyboard.press(documentEnd)
  await page.keyboard.type('Neu getippt.')
  await expect(page.getByRole('tab', { name: 'plan.md (nicht gespeichert)', exact: true })).toBeVisible()

  await switchButton(page, 'Vorschau').click()

  // One paragraph: a single line break does not end it.
  await expect(article(page).locator('p')).toHaveText('Alt. Neu getippt.')
  expect(readFileSync(file, 'utf8')).toBe('# Plan\n\nAlt.\n')

  // Read only: nothing in the preview can be typed into.
  await expect(preview(page).locator('[contenteditable="true"], textarea, input[type="text"]')).toHaveCount(0)
  await article(page).locator('p').first().click()
  await page.keyboard.type('zzz')
  await page.keyboard.press('ControlOrMeta+s')

  await expect.poll(() => readFileSync(file, 'utf8')).toBe('# Plan\n\nAlt.\nNeu getippt.')
  await expect(page.getByRole('tab', { name: 'plan.md', exact: true })).toBeVisible()
  await expect(preview(page)).toBeVisible()
  await switchButton(page, 'Text').click()
  await expect(code(page, 'plan.md').locator('.cm-line')).toHaveText(['# Plan', '', 'Alt.', 'Neu getippt.'])
})

const paragraphs = (count: number, label: string): string =>
  Array.from({ length: count }, (_, index) => `${label} ${index + 1}\n`).join('\n')

test('follows changes from outside without losing the scroll position', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, {
    'long.md': `# Anfang\n\n${paragraphs(120, 'Absatz')}\n## Ende\n`,
  })
  await openPreview(page, 'long.md')
  await expect(article(page).locator('h2')).toHaveText('Ende')
  await preview(page).evaluate((element) => {
    element.scrollTop = 900
  })
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(800)
  const before = await scrollTop(page)

  // Claude writes the file: a new heading at the top and a changed paragraph further down.
  replaceOutside(
    join(root, 'long.md'),
    `# Neuer Anfang\n\n${paragraphs(120, 'Absatz').replace('Absatz 100', 'Absatz hundert')}\n## Ende\n`,
  )

  await expect(article(page).locator('h1')).toHaveText('Neuer Anfang')
  await expect(article(page).getByText('Absatz hundert')).toHaveCount(1)
  expect(Math.abs((await scrollTop(page)) - before)).toBeLessThan(4)
  expect(errors).toEqual([])
})

test('keeps the choice per tab, also across a restart', async ({ endurance }) => {
  const { page } = endurance
  await projectWith(endurance, { 'a.md': '# Eins\n', 'b.md': '# Zwei\n', 'c.ts': 'c\n' })
  await openPreview(page, 'a.md')
  await treeRow(page, 'b.md').click()
  await expect(code(page, 'b.md')).toBeVisible()
  await expect(switchButton(page, 'Text')).toHaveAttribute('aria-pressed', 'true')
  await treeRow(page, 'c.ts').click()
  await expect(code(page, 'c.ts')).toBeVisible()

  // Back to the first: its own choice, not the one of the file before.
  await fileTab(page, 'a.md').click()
  await expect(preview(page)).toBeVisible()
  await expect(switchButton(page, 'Vorschau')).toHaveAttribute('aria-pressed', 'true')
  await fileTab(page, 'b.md').click()
  await expect(code(page, 'b.md')).toBeVisible()
  await expect(preview(page)).toHaveCount(0)

  await endurance.app.close()
  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  try {
    const again = second.page
    await expect(fileTabs(again).getByRole('tab')).toHaveText(['a.md', 'b.md', 'c.ts'])
    // b.md was in front.
    await expect(code(again, 'b.md')).toBeVisible()
    await expect(switchButton(again, 'Text')).toHaveAttribute('aria-pressed', 'true')
    await fileTab(again, 'a.md').click()
    await expect(preview(again)).toBeVisible()
    await expect(article(again).locator('h1')).toHaveText('Eins')
    await expect(switchButton(again, 'Vorschau')).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await second.app.close()
  }
})

test('opens web links in the browser, files of the project in Endurance, and jumps to anchors', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  await stubBrowser(app)
  await projectWith(endurance, {
    'docs/guide.md': [
      '[Web](https://example.com/docs) [Plain](http://example.com)',
      '[Datei](other.md) [Zurück](../README.md#intro) [Mail](mailto:a@b.de) [Außerhalb](../../outside.md)',
      '[Springen](#weiter-unten)',
      '',
      paragraphs(80, 'Füllung'),
      '## Weiter unten',
      '',
      'Hier ist es.',
      '',
    ].join('\n'),
    'docs/other.md': '# Andere Datei\n',
    'README.md': '# Readme\n',
  })
  await treeRow(page, 'docs').click()
  await treeRow(page, 'guide.md').click()
  await expect(code(page, 'guide.md')).toBeVisible()
  await switchButton(page, 'Vorschau').click()
  const links = article(page).locator('a')
  const url = page.url()

  await links.filter({ hasText: 'Web' }).click()
  await links.filter({ hasText: 'Plain' }).click()
  await expect.poll(() => openedLinks(app)).toEqual(['https://example.com/docs', 'http://example.com/'])
  expect(page.url()).toBe(url)

  // Links that lead nowhere do nothing: no address, no navigation.
  await expect(links.filter({ hasText: 'Mail' })).not.toHaveAttribute('href', /.+/)
  await expect(links.filter({ hasText: 'Außerhalb' })).not.toHaveAttribute('href', /.+/)
  await links.filter({ hasText: 'Mail' }).click()
  await links.filter({ hasText: 'Außerhalb' }).click()
  expect(await openedLinks(app)).toHaveLength(2)

  // An anchor scrolls the preview and stays in it.
  expect(await scrollTop(page)).toBe(0)
  await links.filter({ hasText: 'Springen' }).click()
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500)
  await expect(article(page).locator('h2')).toBeInViewport()
  // The target has the focus, so that the next Tab goes on from there (IDE-176).
  await expect(article(page).locator('h2')).toBeFocused()
  await expect(preview(page)).toBeVisible()

  // A file of the project opens in its own tab, in the editor.
  await preview(page).evaluate((element) => {
    element.scrollTop = 0
  })
  await links.filter({ hasText: 'Datei' }).click()
  await expect(fileTab(page, 'other.md')).toHaveAttribute('aria-selected', 'true')
  await expect(code(page, 'other.md')).toBeVisible()
  await fileTab(page, 'guide.md').click()
  await links.filter({ hasText: 'Zurück' }).click()
  await expect(fileTab(page, 'README.md')).toHaveAttribute('aria-selected', 'true')

  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  expect(page.url()).toBe(url)
  expect(await openedLinks(app)).toHaveLength(2)
  expect(errors).toEqual([])
})

test('shows images of the project, and the alt text instead of images from the network', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const requests: string[] = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (!url.startsWith('endurance:') && !url.startsWith('data:')) requests.push(url)
    await route.continue()
  })
  const root = await projectWith(endurance, {
    'docs/page.md': [
      '![Lokal](img/pic.png)',
      '',
      '![Eine Grafik aus dem Netz](https://example.com/chart.png)',
      '',
      '<img src="http://example.com/raw.png" alt="Rohes Bild">',
      '',
      '![Draußen](../../secret.png)',
      '',
    ].join('\n'),
    'docs/img/pic.png': png(40, 20),
  })
  put(join(root, '..'), 'secret.png', png(8, 8))
  await treeRow(page, 'docs').click()
  await treeRow(page, 'page.md').click()
  await switchButton(page, 'Vorschau').click()

  const local = article(page).getByRole('img', { name: 'Lokal' })
  await expect(local).toBeVisible()
  await expect.poll(() => local.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(40)
  expect(await local.getAttribute('src')).toMatch(/^data:image\/png;base64,/)

  for (const alt of ['Eine Grafik aus dem Netz', 'Rohes Bild', 'Draußen']) {
    await expect(article(page).locator('span.image-alt').filter({ hasText: alt })).toBeVisible()
  }
  await expect(article(page).locator('img')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(requests.filter((url) => !url.includes('localhost'))).toEqual([])
  expect(errors).toEqual([])
})

test('cleans raw HTML: no scripts, no event attributes, no iframes', async ({ endurance }) => {
  const { page, errors } = endurance
  await projectWith(endurance, {
    'evil.md': [
      'Vor dem Skript.',
      '',
      '<script>window.mdScriptRan = true</script>',
      '',
      '<img src="x" onerror="window.mdScriptRan = true" alt="kaputt">',
      '',
      '<p onclick="window.mdScriptRan = true" style="position: fixed; inset: 0">Klick mich</p>',
      '',
      '<iframe src="https://example.com" title="fremd"></iframe>',
      '',
      '<a href="javascript:window.mdScriptRan = true">Skriptlink</a>',
      '',
      '<div id="app">Fremde Kennung</div>',
      '',
      'Nach dem Skript.',
    ].join('\n'),
  })

  await openPreview(page, 'evil.md')
  await expect(article(page).getByText('Nach dem Skript.')).toBeVisible()
  await article(page).getByText('Klick mich').click()
  await article(page).getByText('Skriptlink').click()

  await expect(preview(page).locator('script, iframe')).toHaveCount(0)
  expect(await preview(page).evaluate((element) => element.querySelectorAll('[onerror], [onclick], [style]').length)).toBe(0)
  expect(await page.evaluate(() => 'mdScriptRan' in window)).toBe(false)
  // The page's own #app is still the one that holds the application.
  expect(await page.evaluate(() => document.querySelectorAll('#app').length)).toBe(1)
  // Chromium reports a handler that the policy blocks already while DOMPurify parses the HTML
  // (in a document that never runs anything). Nothing else may be reported.
  expect(errors.filter((error) => !error.startsWith('Executing inline event handler'))).toEqual([])
})

test('lays out wide tables, wide pictures, long words, mark and kbd sensibly (IDE-158)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const columns = Array.from({ length: 12 }, (_, index) => `Spalte${index + 1}`)
  const table = [
    `| ${columns.join(' | ')} |`,
    `|${columns.map(() => '---').join('|')}|`,
    `| ${columns.map((_, index) => `Wert${index + 1}`).join(' | ')} |`,
  ].join('\n')
  await projectWith(endurance, {
    'layout.md': [
      '# Layout',
      '',
      table,
      '',
      '<img src="wide.png" width="1600" height="400" alt="Breit">',
      '',
      `Ein sehr langes Wort: ${'Donaudampfschifffahrt'.repeat(8)} bricht um.`,
      '',
      'Das ist <mark>markiert</mark> und <kbd>⌘S</kbd> drücken.',
      '',
    ].join('\n'),
    'wide.png': png(1600, 400),
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await openPreview(page, 'layout.md')
  const picture = article(page).getByRole('img', { name: 'Breit' })
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1600)

  // The table is as wide as its words need and scrolls; no cell breaks inside of a word.
  const grid = article(page).locator('table')
  const sizes = await grid.evaluate((element) => ({
    scroll: element.scrollWidth,
    client: element.clientWidth,
    header: element.querySelector('th')?.getBoundingClientRect().height ?? 0,
  }))
  expect(sizes.scroll).toBeGreaterThan(sizes.client)
  expect(sizes.header, 'the header is one line').toBeLessThan(45)

  // The picture shrinks with its proportions, and the long word breaks inside of the column.
  const box = await picture.boundingBox()
  const column = await article(page).boundingBox()
  expect(box?.width).toBeLessThanOrEqual((column?.width ?? 0) + 1)
  expect(box?.height).toBeCloseTo((box?.width ?? 0) / 4, 0)
  expect(await preview(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)

  // mark and kbd are made of the palette, and follow it.
  const looks = (): Promise<string[]> =>
    article(page).evaluate((element) => {
      const style = (selector: string) => getComputedStyle(element.querySelector(selector) as Element)
      return [style('mark').backgroundColor, style('kbd').backgroundColor, style('kbd').borderTopColor]
    })
  const light = await looks()
  await page.emulateMedia({ colorScheme: 'dark' })
  const dark = await looks()
  expect(light[0]).not.toBe('rgb(255, 255, 0)')
  expect(light[2]).not.toBe('rgb(0, 0, 0)')
  expect(dark).not.toEqual(light)
  expect(dark[0]).not.toBe(light[0])
  expect(errors).toEqual([])
})

declare global {
  // In the main process of the app under test.
  var requestedUrls: string[]
}

test('raw HTML makes the preview request nothing from outside the project (IDE-137)', async ({
  endurance,
}) => {
  const { app, page, tempDir, errors } = endurance
  const outside = join(tempDir, 'outside')
  const picture = put(outside, 'secret.png', png(8, 8))
  // What every request of the window is, seen from the main process: the preview is the only
  // thing that could cause one to these two places.
  await app.evaluate(({ session }) => {
    globalThis.requestedUrls = []
    const note = (details: { url: string }): void => {
      globalThis.requestedUrls.push(details.url)
    }
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['<all_urls>'] },
      (details, callback) => {
        note(details)
        callback({})
      },
    )
  })
  await projectWith(endurance, {
    'README.md': [
      '# Probe',
      '',
      `<video id="v1" poster="${picture}" width="40" height="40"></video>`,
      '<video id="v2" poster="//audit-probe.invalid/share/x.png"></video>',
      `<audio id="a1" src="${picture}"></audio>`,
      `<svg width="20" height="20"><image id="s1" href="${picture}" width="20" height="20"/></svg>`,
      `<img id="i1" src="${picture}">`,
      '<map name="m"><area id="ar" href="https://example.com/x" shape="rect" coords="0,0,9,9"></map>',
      '<dialog open id="d1">dialog text</dialog>',
      '<div popover id="p1">pop</div>',
      '',
      '[docs](https://example.com/docs)',
      '',
    ].join('\n'),
  })

  await openPreview(page, 'README.md')
  await expect(article(page).getByRole('heading', { name: 'Probe' })).toBeVisible()
  await page.waitForTimeout(1500)

  const requested = await app.evaluate(() => globalThis.requestedUrls)
  expect(requested.filter((url) => /outside|audit-probe/.test(url))).toEqual([])
  await expect(preview(page).locator('video, audio, image, area, dialog, [popover]')).toHaveCount(0)
  await expect(article(page).getByRole('link', { name: 'docs' })).toHaveAttribute(
    'title',
    'https://example.com/docs',
  )
  expect(errors).toEqual([])
})

test('the switch has names for assistive technology, is reached by keyboard, and the text can be selected', async ({
  endurance,
}) => {
  const { page } = endurance
  await projectWith(endurance, { 'plan.md': '# Titel\n\nEin Satz zum Markieren.\n' })
  await treeRow(page, 'plan.md').click()
  await expect(code(page, 'plan.md')).toBeVisible()

  await expect(viewSwitch(page).getByRole('button')).toHaveText(['Text', 'Vorschau'])
  await switchButton(page, 'Text').focus()
  await page.keyboard.press('Tab')
  await expect(switchButton(page, 'Vorschau')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(preview(page)).toBeVisible()
  await expect(page.getByRole('document', { name: 'Vorschau von plan.md' })).toBeVisible()
  await expect(switchButton(page, 'Vorschau')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Shift+Tab')
  await expect(switchButton(page, 'Text')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(code(page, 'plan.md')).toBeVisible()
  await expect(preview(page)).toHaveCount(0)

  await switchButton(page, 'Vorschau').click()
  const sentence = article(page).locator('p')
  await expect(sentence).toHaveCSS('user-select', 'text')
  await sentence.click({ clickCount: 3 })
  expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe(
    'Ein Satz zum Markieren.',
  )
})
