import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from './harness'

const appRoot = resolve(__dirname, '../..')

const separatorNames = {
  left: 'Breite der linken Spalte',
  right: 'Breite der rechten Spalte',
  bottom: 'Höhe der unteren Fläche',
} as const

const separator = (page: Page, pane: keyof typeof separatorNames): Locator =>
  page.getByRole('separator', { name: separatorNames[pane] })

async function box(locator: Locator): Promise<{
  x: number
  y: number
  width: number
  height: number
}> {
  await expect(locator).toBeVisible()
  const result = await locator.boundingBox()
  if (result === null) throw new Error('The element has no box')
  return result
}

const area = (page: Page, name: string): Locator => page.getByTestId(`area-${name}`)

/** The sizes of the three resizable panes, as drawn. */
async function paneSizes(page: Page): Promise<{ left: number; right: number; bottom: number }> {
  return {
    left: (await box(area(page, 'files'))).width,
    right: (await box(area(page, 'claude'))).width,
    bottom: (await box(area(page, 'terminal'))).height,
  }
}

async function drag(page: Page, handle: Locator, dx: number, dy: number, grabOffset = 0) {
  const { x, y, width, height } = await box(handle)
  // The line is 1 px thin. `grabOffset` grabs beside it, across its direction.
  const vertical = height > width
  const startX = vertical ? x + grabOffset : Math.round(x + width / 2)
  const startY = vertical ? Math.round(y + height / 2) : y + grabOffset
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + dx, startY + dy, { steps: 5 })
  await page.mouse.up()
}

async function setWindowSize(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size[0], size[1]),
    [width, height] as const,
  )
  await expect
    .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
    .toEqual([width, height])
}

// The window frame shows once a project is open.
test.beforeEach(async ({ endurance }) => {
  await endurance.openProjects('demo')
})

test('shows the areas of the Werkbank window at the sizes of the design', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await setWindowSize(app, page, 1280, 800)

  // What fills the areas of the project tabs, files and editor is tested with them.
  await expect(area(page, 'project-tabs').getByRole('tab')).toHaveText(['demo'])
  const placeholders = {
    changes: 'Kein Git-Repository',
    'git-log': 'Kein Git-Repository',
    claude: 'Noch keine Claude-Sitzung',
  }
  for (const [name, text] of Object.entries(placeholders)) {
    await expect(area(page, name), name).toContainText(text)
  }

  expect(await box(area(page, 'title-bar'))).toEqual({ x: 0, y: 0, width: 1280, height: 46 })
  expect(await box(area(page, 'status-bar'))).toEqual({ x: 0, y: 774, width: 1280, height: 26 })
  expect(await box(area(page, 'tool-rail'))).toEqual({ x: 0, y: 46, width: 44, height: 728 })
  expect(await paneSizes(page)).toEqual({ left: 250, right: 380, bottom: 250 })

  const files = await box(area(page, 'files'))
  const changes = await box(area(page, 'changes'))
  const editor = await box(area(page, 'editor'))
  const terminal = await box(area(page, 'terminal'))
  const gitLog = await box(area(page, 'git-log'))
  const claude = await box(area(page, 'claude'))
  expect(files).toMatchObject({ x: 44, y: 46 })
  expect(changes.y + changes.height, 'changes sit at the bottom of the left column').toBe(774)
  expect(files.y + files.height).toBe(changes.y)
  expect(editor).toMatchObject({ x: 295, y: 46, width: 604 })
  expect(terminal.y, 'the bottom pane sits under the editor').toBe(editor.y + editor.height + 1)
  expect(terminal.x).toBe(editor.x)
  expect(gitLog.x, 'the git log sits beside the terminal').toBeGreaterThan(terminal.x)
  expect(Math.abs(gitLog.width - terminal.width)).toBeLessThanOrEqual(1)
  expect(gitLog.x + gitLog.width).toBe(editor.x + editor.width)
  expect(claude).toMatchObject({ y: 46, height: 728 })
  expect(claude.x + claude.width).toBe(1280)

  await expect(area(page, 'status-bar').getByTestId('app-info')).toBeVisible()
  expect(errors).toEqual([])
})

test('uses the design values', async ({ endurance }) => {
  const { page } = endurance
  await expect(area(page, 'claude')).toBeVisible()

  const background = (name: string): Promise<string> =>
    area(page, name).evaluate((element) => {
      let current: Element | null = element
      while (current !== null) {
        const color = getComputedStyle(current).backgroundColor
        if (color !== 'rgba(0, 0, 0, 0)') return color
        current = current.parentElement
      }
      return 'none'
    })

  expect({
    titleBar: await background('title-bar'),
    toolRail: await background('tool-rail'),
    files: await background('files'),
    changes: await background('changes'),
    editor: await background('editor'),
    claude: await background('claude'),
    statusBar: await background('status-bar'),
  }).toEqual({
    titleBar: 'rgb(230, 232, 238)',
    toolRail: 'rgb(236, 238, 243)',
    files: 'rgb(250, 251, 252)',
    changes: 'rgb(255, 255, 255)',
    editor: 'rgb(255, 255, 255)',
    claude: 'rgb(250, 251, 252)',
    statusBar: 'rgb(230, 232, 238)',
  })
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(27, 33, 48)')
  await expect(page.locator('body')).toHaveCSS('font-size', '13px')
  await expect(page.locator('body')).toHaveCSS('font-family', /^"IBM Plex Sans"/)
  await expect(area(page, 'status-bar')).toHaveCSS('font-size', '12px')
})

test('ships IBM Plex Sans and Mono with their licenses', async ({ endurance }) => {
  const { page, errors } = endurance

  // The placeholders are set in Plex Sans, so the app loads it without being asked.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some(
          (face) => face.family.includes('IBM Plex Sans') && face.status === 'loaded',
        ),
      ),
    )
    .toBe(true)

  // Every other face has to load too: the content security policy only allows the app's own
  // files, so a remote or inlined font would fail here.
  const fonts = await page.evaluate(async () => {
    const faces = [...document.fonts].filter((face) => face.family.includes('IBM Plex'))
    const states = await Promise.all(
      faces.map((face) =>
        face.load().then(
          () => face.status,
          () => 'error',
        ),
      ),
    )
    const names = faces.map((face) => `${face.family.replaceAll('"', '')} ${face.weight}`)
    return {
      names: [...new Set(names)].sort(),
      failed: states.filter((state) => state !== 'loaded').length,
    }
  })

  expect(fonts).toEqual({
    names: [
      'IBM Plex Mono 400',
      'IBM Plex Mono 500',
      'IBM Plex Mono 700',
      'IBM Plex Sans 400',
      'IBM Plex Sans 500',
      'IBM Plex Sans 600',
    ],
    failed: 0,
  })
  expect(errors).toEqual([])

  for (const [file, name] of [
    ['IBM-Plex-Sans-OFL.txt', 'ibm-plex-sans'],
    ['IBM-Plex-Mono-OFL.txt', 'ibm-plex-mono'],
  ] as const) {
    const shipped = resolve(appRoot, 'out/renderer/licenses', file)
    expect(existsSync(shipped), shipped).toBe(true)
    expect(readFileSync(shipped, 'utf8'), 'matches the installed package').toBe(
      readFileSync(resolve(appRoot, 'node_modules/@fontsource', name, 'LICENSE'), 'utf8'),
    )
  }
})

test('draws its own title bar around the macOS traffic lights', async ({ endurance }) => {
  test.skip(process.platform !== 'darwin', 'Elsewhere the system draws the title bar and its buttons')
  const { app, page } = endurance
  await expect(area(page, 'title-bar')).toBeVisible()

  const frame = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    return {
      bounds: window?.getBounds(),
      content: window?.getContentBounds(),
      buttons: window?.getWindowButtonPosition(),
    }
  })

  expect(frame.content, 'no native title bar above the page').toEqual(frame.bounds)
  expect(frame.buttons).toEqual({ x: 12, y: 16 })
  expect((await box(area(page, 'project-tabs'))).x).toBeGreaterThanOrEqual(80)

  // The title bar moves the window. Whatever later tickets put into it stays clickable.
  const regions = await area(page, 'title-bar').evaluate((titleBar) => {
    const button = document.createElement('button')
    const tab = document.createElement('div')
    tab.setAttribute('role', 'tab')
    titleBar.querySelector('[data-testid="area-project-tabs"]')?.append(button, tab)
    return [titleBar, button, tab].map((element) =>
      getComputedStyle(element).getPropertyValue('-webkit-app-region'),
    )
  })
  expect(regions).toEqual(['drag', 'no-drag', 'no-drag'])
})

test('cannot be made smaller than 960 x 600', async ({ endurance }) => {
  const { app, page } = endurance
  await expect(page.locator('#app')).toBeAttached()

  const minimum = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.getMinimumSize(),
  )

  expect(minimum).toEqual([960, 600])
})

test('resizes the columns and the bottom pane by dragging', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await setWindowSize(app, page, 1280, 800)

  await drag(page, separator(page, 'left'), 60, 0)
  expect(await paneSizes(page)).toEqual({ left: 310, right: 380, bottom: 250 })

  // The grabbed line takes the focus, so the arrow keys can continue. Once the pointer has
  // left, it does not stay marked as it would after tabbing to it.
  await page.mouse.move(600, 200)
  await expect(separator(page, 'left')).toBeFocused()
  await expect(separator(page, 'left')).toHaveCSS('background-color', 'rgb(211, 215, 224)')

  // A few pixels beside the line still grab it.
  await drag(page, separator(page, 'right'), -50, 0, -3)
  expect(await paneSizes(page)).toEqual({ left: 310, right: 430, bottom: 250 })

  await drag(page, separator(page, 'bottom'), 0, -40, 3)
  expect(await paneSizes(page)).toEqual({ left: 310, right: 430, bottom: 290 })

  // Moving across a line after the button is up changes nothing.
  const { x, y } = await box(separator(page, 'left'))
  await page.mouse.move(x + 3, y + 100)
  await page.mouse.move(x - 3, y + 100, { steps: 6 })
  expect(await paneSizes(page)).toEqual({ left: 310, right: 430, bottom: 290 })

  // Only the primary button drags.
  await page.mouse.move(x, y + 100)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(x + 40, y + 100, { steps: 5 })
  await page.mouse.up({ button: 'right' })
  expect(await paneSizes(page)).toEqual({ left: 310, right: 430, bottom: 290 })
  expect(errors).toEqual([])
})

test('dragging cannot make any area vanish', async ({ endurance }) => {
  const { app, page } = endurance
  await setWindowSize(app, page, 1280, 800)

  await drag(page, separator(page, 'left'), -1000, 0)
  await drag(page, separator(page, 'right'), 1000, 0)
  await drag(page, separator(page, 'bottom'), 0, 1000)
  expect(await paneSizes(page)).toEqual({ left: 180, right: 280, bottom: 120 })

  await drag(page, separator(page, 'right'), -1000, 0)
  await drag(page, separator(page, 'left'), 1000, 0)
  await drag(page, separator(page, 'bottom'), 0, -1000)

  const editor = await box(area(page, 'editor'))
  expect(editor.width).toBe(360)
  expect(editor.height).toBe(160)
  expect(await paneSizes(page)).toEqual({ left: 180, right: 694, bottom: 567 })
})

test('lets the Claude column grow far beyond 720 px, by narrowing the left column', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  await setWindowSize(app, page, 1600, 900)

  await drag(page, separator(page, 'right'), -400, 0)
  expect(await paneSizes(page)).toMatchObject({ left: 250, right: 780 })

  // Beyond what the left column leaves, it gives way down to its minimum.
  await drag(page, separator(page, 'right'), -1000, 0)
  expect(await paneSizes(page)).toMatchObject({ left: 180, right: 1014 })
  expect((await box(area(page, 'editor'))).width).toBe(360)

  // The keyboard uses the same limits.
  const right = separator(page, 'right')
  await expect(right).toHaveAttribute('aria-valuemax', '1014')
  await right.press('Home')
  expect((await paneSizes(page)).right).toBe(280)
  await right.press('End')
  expect((await paneSizes(page)).right).toBe(1014)
  expect(errors).toEqual([])
})

test('hides and shows the terminal and the git log with the icons at the foot of the rail', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  await setWindowSize(app, page, 1280, 800)
  const rail = area(page, 'tool-rail')
  const terminal = rail.getByRole('button', { name: 'Terminal', exact: true })
  const gitLog = rail.getByRole('button', { name: 'Git-Verlauf', exact: true })
  const bottom = page.locator('#pane-bottom')

  // At the foot of the rail, both shown at first.
  await expect(terminal).toHaveAttribute('aria-pressed', 'true')
  await expect(gitLog).toHaveAttribute('aria-pressed', 'true')
  await expect(terminal).toHaveAttribute('title', 'Terminal')
  await expect(gitLog).toHaveAttribute('title', 'Git-Verlauf')
  const railBox = await box(rail)
  expect((await box(gitLog)).y + 32).toBeGreaterThan(railBox.y + railBox.height - 20)
  const both = await box(bottom)
  expect((await box(area(page, 'terminal'))).width).toBeLessThan(both.width * 0.6)

  // Only one shown: it takes the whole width.
  await gitLog.click()
  await expect(gitLog).toHaveAttribute('aria-pressed', 'false')
  await expect(area(page, 'git-log')).toBeHidden()
  expect((await box(area(page, 'terminal'))).width).toBe(both.width)
  await gitLog.click()
  await terminal.click()
  await expect(area(page, 'terminal')).toBeHidden()
  expect((await box(area(page, 'git-log'))).width).toBe(both.width)

  // Neither shown: the pane and its line are gone, the editor has the height.
  const editorHeight = (await box(area(page, 'editor'))).height
  await gitLog.click()
  await expect(bottom).toBeHidden()
  await expect(separator(page, 'bottom')).toBeHidden()
  expect((await box(area(page, 'editor'))).height).toBe(editorHeight + both.height + 1)

  // Back again at the old height.
  await terminal.click()
  await expect(bottom).toBeVisible()
  expect((await box(bottom)).height).toBe(both.height)
  expect(errors).toEqual([])
})

test('resizes with the keyboard', async ({ endurance }) => {
  const { app, page } = endurance
  await setWindowSize(app, page, 1280, 800)
  const left = separator(page, 'left')
  await expect(left).toBeVisible()

  // Each separator is a stop in the tab order. What lies between them depends on the areas, so
  // every one is left and reached again.
  const tabTo = async (target: Locator): Promise<void> => {
    await target.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(target).not.toBeFocused()
    await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await tabTo(left)
  await expect(left).toHaveAttribute('aria-orientation', 'vertical')
  await expect(left).toHaveAttribute('aria-controls', 'pane-left')
  await expect(left).toHaveAttribute('aria-valuenow', '250')
  await expect(left).toHaveAttribute('aria-valuemin', '180')
  await expect(left).toHaveAttribute('aria-valuemax', '480')
  // The focused line is visibly marked.
  await expect(left).toHaveCSS('background-color', 'rgb(43, 85, 224)')

  await page.keyboard.press('ArrowRight')
  expect((await paneSizes(page)).left).toBe(260)
  await page.keyboard.press('Shift+ArrowRight')
  expect((await paneSizes(page)).left).toBe(310)
  await page.keyboard.press('ArrowLeft')
  await expect(left).toHaveAttribute('aria-valuenow', '300')
  await page.keyboard.press('Home')
  expect((await paneSizes(page)).left).toBe(180)
  await page.keyboard.press('End')
  expect((await paneSizes(page)).left).toBe(480)
  // Shortcuts with a modifier belong to someone else.
  await page.keyboard.press('ControlOrMeta+ArrowLeft')
  expect((await paneSizes(page)).left).toBe(480)
  await page.keyboard.press('Home')

  const bottom = separator(page, 'bottom')
  await tabTo(bottom)
  await expect(bottom).toHaveAttribute('aria-orientation', 'horizontal')
  await page.keyboard.press('ArrowUp')
  expect((await paneSizes(page)).bottom).toBe(260)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  expect((await paneSizes(page)).bottom).toBe(240)

  // The arrows move the line, so for the right column "left" means wider.
  const right = separator(page, 'right')
  await tabTo(right)
  await page.keyboard.press('ArrowLeft')
  expect((await paneSizes(page)).right).toBe(390)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  expect((await paneSizes(page)).right).toBe(370)
})

test('stays usable at the minimum window size', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await setWindowSize(app, page, 1280, 800)
  await separator(page, 'left').press('End')
  await separator(page, 'bottom').press('End')
  // 233 px belong to the bars and the least the editor keeps; where the menu bar is inside of the
  // window, the page can be lower than asked for.
  const height = await page.evaluate(() => window.innerHeight)
  expect(await paneSizes(page)).toEqual({ left: 480, right: 380, bottom: height - 233 })

  await setWindowSize(app, page, 960, 600)

  await expect
    .poll(async () => (await box(area(page, 'editor'))).width, { message: 'editor column' })
    .toBe(360)
  const sizes = await paneSizes(page)
  expect(sizes.left).toBeGreaterThanOrEqual(180)
  expect(sizes.right).toBeGreaterThanOrEqual(280)
  expect(sizes.bottom).toBe(367)
  expect((await box(area(page, 'editor'))).height).toBe(160)
  for (const name of [
    'title-bar',
    'project-tabs',
    'tool-rail',
    'files',
    'changes',
    'editor',
    'terminal',
    'git-log',
    'claude',
    'status-bar',
  ]) {
    const { x, y, width, height } = await box(area(page, name))
    expect(x >= 0 && y >= 0 && x + width <= 960 && y + height <= 600, `${name} is inside`).toBe(
      true,
    )
    expect(Math.min(width, height), `${name} has a size`).toBeGreaterThanOrEqual(26)
  }
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]),
  ).toEqual([960, 600])

  // The chosen sizes come back with the room for them.
  await setWindowSize(app, page, 1280, 800)
  await expect.poll(() => paneSizes(page)).toEqual({ left: 480, right: 380, bottom: 567 })
  expect(errors).toEqual([])
})
