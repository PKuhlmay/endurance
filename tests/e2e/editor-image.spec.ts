import type { Locator, Page } from '@playwright/test'
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'
import { gif, ico, png, webp } from './image-files'
import { documentEnd } from './platform'

function put(root: string, name: string, content: string | Buffer): string {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** The way other programs replace a file: as a whole. */
function replaceOutside(path: string, content: string | Buffer): void {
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

const fileTabs = (page: Page): Locator => page.getByRole('tablist', { name: 'Offene Dateien' })
const fileTab = (page: Page, name: string): Locator =>
  fileTabs(page).getByRole('tab', { name, exact: true })
const treeRow = (page: Page, name: string): Locator =>
  page.getByRole('tree').getByRole('treeitem', { name, exact: true })
const picture = (page: Page, name: string | RegExp): Locator => page.getByRole('img', { name })
const area = (page: Page): Locator => page.getByTestId('image-view').locator('.scroller')
const info = (page: Page): Locator => page.getByTestId('image-info')
const zoom = (page: Page): Locator => page.getByTestId('image-zoom')
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const viewSwitch = (page: Page): Locator => page.getByRole('group', { name: 'Ansicht' })
const switchButton = (page: Page, name: string): Locator =>
  viewSwitch(page).getByRole('button', { name, exact: true })
const message = (page: Page): Locator => page.getByTestId('area-editor').getByTestId('editor-refused')

const sizeOf = (path: string): string => `${statSync(path).size} B`
const width = async (locator: Locator): Promise<number> =>
  (await locator.boundingBox())?.width ?? -1

test('opens a PNG from the tree as an image, centered on a checkerboard, never above 100 %', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await projectWith(endurance, { 'art/logo.png': png(120, 60, [220, 60, 60], true) })
  const file = join(root, 'art/logo.png')

  await treeRow(page, 'art').click()
  await treeRow(page, 'logo.png').click()

  const logo = picture(page, 'Bild logo.png, 120 × 60 Pixel')
  await expect(logo).toBeVisible()
  await expect(fileTab(page, 'logo.png')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('breadcrumb')).toHaveText('art › logo.png')
  await expect(info(page)).toHaveText(`120 × 60 px · ${sizeOf(file)} · PNG`)
  await expect(zoom(page)).toHaveText('100 %')
  expect(await width(logo)).toBeCloseTo(120, 0)
  // No text editor and no notice about a binary file.
  await expect(page.getByText('Das ist eine Binärdatei')).toHaveCount(0)
  await expect(page.getByTestId('cursor-position')).toHaveCount(0)

  // In the middle of the area, on a checkerboard.
  const [box, frame] = await Promise.all([logo.boundingBox(), area(page).boundingBox()])
  expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo((frame?.x ?? 0) + (frame?.width ?? 0) / 2, 0)
  expect((box?.y ?? 0) + (box?.height ?? 0) / 2).toBeCloseTo((frame?.y ?? 0) + (frame?.height ?? 0) / 2, 0)
  expect(await logo.evaluate((image) => getComputedStyle(image).backgroundImage)).toContain(
    'conic-gradient',
  )
  expect(errors).toEqual([])
})

test('fits a large image into the area, and zooms with the buttons, the wheel and the pinch', async ({
  endurance,
}) => {
  const { page } = endurance
  await projectWith(endurance, { 'big.png': png(4000, 3000) })
  await treeRow(page, 'big.png').click()
  const big = picture(page, 'Bild big.png, 4000 × 3000 Pixel')
  await expect(big).toBeVisible()

  // Fitted: all of it is in the area, and the zoom says by how much.
  const frame = (await area(page).boundingBox()) ?? { width: 0, height: 0 }
  expect(await width(big)).toBeLessThan(frame.width)
  await expect(zoom(page)).not.toHaveText('100 %')
  await expect(page.getByRole('button', { name: 'Einpassen' })).toHaveAttribute('aria-pressed', 'true')
  const fitted = await width(big)

  await page.getByRole('button', { name: '100 %' }).click()
  await expect(zoom(page)).toHaveText('100 %')
  expect(await big.evaluate((image) => image.getBoundingClientRect().width)).toBeCloseTo(4000, 0)

  await page.getByRole('button', { name: 'Verkleinern' }).click()
  await expect(zoom(page)).toHaveText('75 %')
  await page.getByRole('button', { name: 'Vergrößern' }).click()
  await page.getByRole('button', { name: 'Vergrößern' }).click()
  await expect(zoom(page)).toHaveText('150 %')

  await page.getByRole('button', { name: 'Einpassen' }).click()
  expect(await width(big)).toBeCloseTo(fitted, 0)

  // ⌘ and the wheel zoom in; the pinch of a trackpad arrives as a wheel with ctrl. A plain
  // wheel only scrolls.
  const wheel = (deltaY: number, modifier: 'metaKey' | 'ctrlKey' | null): Promise<void> =>
    area(page).evaluate(
      (element, [delta, key]) => {
        const box = element.getBoundingClientRect()
        element.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: delta as number,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
            bubbles: true,
            cancelable: true,
            ...(key ? { [key as string]: true } : {}),
          }),
        )
      },
      [deltaY, modifier],
    )
  await wheel(-100, null)
  expect(await width(big)).toBeCloseTo(fitted, 0)
  await wheel(-100, 'metaKey')
  const zoomedByCommand = await width(big)
  expect(zoomedByCommand).toBeGreaterThan(fitted * 1.2)
  await wheel(-100, 'ctrlKey')
  expect(await width(big)).toBeGreaterThan(zoomedByCommand * 1.2)
  await wheel(100, 'ctrlKey')
  await wheel(100, 'ctrlKey')
  await wheel(100, 'ctrlKey')
  expect(await width(big)).toBeLessThan(zoomedByCommand)
})

test('lets a larger image be moved with the mouse', async ({ endurance }) => {
  const { page } = endurance
  await projectWith(endurance, { 'big.png': png(4000, 3000) })
  await treeRow(page, 'big.png').click()
  await expect(picture(page, 'Bild big.png, 4000 × 3000 Pixel')).toBeVisible()
  await page.getByRole('button', { name: '100 %' }).click()
  await expect(zoom(page)).toHaveText('100 %')

  const position = (): Promise<[number, number]> =>
    area(page).evaluate((element) => [element.scrollLeft, element.scrollTop])
  expect(await position()).toEqual([expect.any(Number), expect.any(Number)])
  const frame = (await area(page).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
  const [startLeft, startTop] = await position()
  await page.mouse.move(frame.x + 300, frame.y + 200)
  await page.mouse.down()
  await page.mouse.move(frame.x + 200, frame.y + 120, { steps: 4 })
  await page.mouse.up()

  const [left, top] = await position()
  expect(left - startLeft).toBeCloseTo(100, -1)
  expect(top - startTop).toBeCloseTo(80, -1)
})

test('opens every format of the list, also through ⌘P', async ({ endurance }) => {
  const { page, errors } = endurance
  await projectWith(endurance, {
    'a.png': png(10, 5),
    'b.gif': gif,
    'c.webp': webp,
    'd.ico': ico(),
  })

  await page.keyboard.press('ControlOrMeta+p')
  const finder = page.getByRole('dialog', { name: 'Datei suchen' })
  await finder.getByRole('combobox').fill('b.gif')
  await expect(finder.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(picture(page, 'Bild b.gif, 1 × 1 Pixel')).toBeVisible()
  await expect(info(page)).toContainText('GIF')

  await treeRow(page, 'c.webp').click()
  await expect(picture(page, 'Bild c.webp, 1 × 1 Pixel')).toBeVisible()
  await expect(info(page)).toContainText('WebP')
  await treeRow(page, 'd.ico').click()
  await expect(picture(page, 'Bild d.ico, 16 × 16 Pixel')).toBeVisible()
  await expect(info(page)).toContainText('ICO')
  await treeRow(page, 'a.png').click()
  await expect(picture(page, 'Bild a.png, 10 × 5 Pixel')).toBeVisible()
  await expect(fileTabs(page).getByRole('tab')).toHaveText(['b.gif', 'c.webp', 'd.ico', 'a.png'])
  expect(errors).toEqual([])
})

test('loads the image again when the file changes, and says when it is gone', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = await projectWith(endurance, { 'logo.png': png(120, 60) })
  const file = join(root, 'logo.png')
  await treeRow(page, 'logo.png').click()
  await expect(picture(page, 'Bild logo.png, 120 × 60 Pixel')).toBeVisible()

  replaceOutside(file, png(80, 40, [30, 90, 200]))
  await expect(picture(page, 'Bild logo.png, 80 × 40 Pixel')).toBeVisible()
  await expect(info(page)).toHaveText(`80 × 40 px · ${sizeOf(file)} · PNG`)

  rmSync(file)
  await expect(message(page)).toHaveText('Diese Datei gibt es nicht (mehr).')
  await expect(picture(page, /^Bild logo.png/)).toHaveCount(0)

  put(root, 'logo.png', png(30, 30))
  await expect(picture(page, 'Bild logo.png, 30 × 30 Pixel')).toBeVisible()
})

test('does not load an image over 20 MB, and says so', async ({ endurance }) => {
  const { page } = endurance
  await projectWith(endurance, { 'huge.png': Buffer.alloc(20 * 1024 * 1024 + 1) })

  await treeRow(page, 'huge.png').click()

  await expect(message(page)).toHaveText('Dieses Bild ist größer als 20 MB und wird nicht geladen.')
  await expect(page.getByTestId('image-view')).toHaveCount(0)
})

test('an image tab is a tab like any other: menu, ⌘W, and back after a restart', async ({
  endurance,
}) => {
  const { page } = endurance
  await projectWith(endurance, {
    'a.png': png(10, 5),
    'b.png': png(20, 10),
    'notes.txt': 'text\n',
  })
  await treeRow(page, 'a.png').click()
  await treeRow(page, 'b.png').click()
  await treeRow(page, 'notes.txt').click()
  await expect(code(page, 'notes.txt')).toBeVisible()

  await fileTab(page, 'a.png').click()
  await expect(picture(page, 'Bild a.png, 10 × 5 Pixel')).toBeVisible()
  await fileTab(page, 'a.png').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Andere schließen' }).click()
  await expect(fileTabs(page).getByRole('tab')).toHaveText(['a.png'])

  await treeRow(page, 'b.png').click()
  await expect(picture(page, 'Bild b.png, 20 × 10 Pixel')).toBeVisible()
  await endurance.app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('close-file-tab')?.click()
  })
  await expect(fileTabs(page).getByRole('tab')).toHaveText(['a.png'])
  await expect(picture(page, 'Bild a.png, 10 × 5 Pixel')).toBeVisible()

  await treeRow(page, 'b.png').click()
  await expect(picture(page, 'Bild b.png, 20 × 10 Pixel')).toBeVisible()
  // The state is written a moment after the last change, and when the app quits.
  await endurance.app.close()
  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  try {
    await expect(fileTabs(second.page).getByRole('tab')).toHaveText(['a.png', 'b.png'])
    await expect(fileTab(second.page, 'b.png')).toHaveAttribute('aria-selected', 'true')
    await expect(picture(second.page, 'Bild b.png, 20 × 10 Pixel')).toBeVisible()
    await fileTab(second.page, 'a.png').click()
    await expect(picture(second.page, 'Bild a.png, 10 × 5 Pixel')).toBeVisible()
  } finally {
    await second.app.close()
  }
})

const svg = (size: string, extra = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect width="100%" height="100%" fill="#2b55e0"/>${extra}</svg>\n`

test('opens an SVG as text; the switch in the header shows it as an image', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await projectWith(endurance, { 'logo.svg': svg('width="100" height="50"') })

  await treeRow(page, 'logo.svg').click()

  await expect(code(page, 'logo.svg')).toBeVisible()
  await expect(viewSwitch(page)).toBeVisible()
  await expect(switchButton(page, 'Text')).toHaveAttribute('aria-pressed', 'true')
  await expect(switchButton(page, 'Bild')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('image-view')).toHaveCount(0)

  await switchButton(page, 'Bild').click()
  await expect(picture(page, 'Bild logo.svg, 100 × 50 Pixel')).toBeVisible()
  await expect(info(page)).toContainText('100 × 50 px')
  await expect(info(page)).toContainText('SVG')
  await expect(switchButton(page, 'Bild')).toHaveAttribute('aria-pressed', 'true')
  await expect(code(page, 'logo.svg')).toBeHidden()

  await switchButton(page, 'Text').click()
  await expect(code(page, 'logo.svg')).toBeVisible()
  await expect(page.getByTestId('image-view')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the switch is reachable by keyboard, and the image shows unsaved text', async ({
  endurance,
}) => {
  const { page } = endurance
  await projectWith(endurance, { 'logo.svg': svg('width="100" height="50"'), 'a.ts': 'a\n' })
  await treeRow(page, 'logo.svg').click()
  await expect(code(page, 'logo.svg')).toBeVisible()

  // Make the text differ from the file: a bigger picture, not saved.
  await code(page, 'logo.svg').focus()
  await page.keyboard.press(documentEnd)
  await page.keyboard.type('<!-- changed -->')
  await switchButton(page, 'Text').focus()
  await page.keyboard.press('Tab')
  await expect(switchButton(page, 'Bild')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(picture(page, 'Bild logo.svg, 100 × 50 Pixel')).toBeVisible()
  await expect(fileTab(page, 'logo.svg (nicht gespeichert)')).toBeVisible()

  await treeRow(page, 'a.ts').click()
  await expect(viewSwitch(page)).toHaveCount(0)
})

test('as an image, an SVG runs no script and loads nothing from the network', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const requests: string[] = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (!url.startsWith('endurance:') && !url.startsWith('data:')) requests.push(url)
    await route.continue()
  })
  await projectWith(endurance, {
    'evil.svg': svg(
      'width="64" height="64"',
      '<script>window.svgScriptRan = true</script>' +
        '<image href="http://127.0.0.1:9/pixel.png" width="10" height="10"/>' +
        '<rect width="5" height="5" onload="window.svgScriptRan = true"/>',
    ),
  })
  await treeRow(page, 'evil.svg').click()
  await switchButton(page, 'Bild').click()
  const evil = picture(page, 'Bild evil.svg, 64 × 64 Pixel')
  await expect(evil).toBeVisible()

  await page.waitForTimeout(500)
  expect(await page.evaluate(() => 'svgScriptRan' in window)).toBe(false)
  expect(requests.filter((url) => url.includes('127.0.0.1'))).toEqual([])
  expect(errors).toEqual([])
})
