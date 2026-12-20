import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { answerQuestions, clickMenu, expect, launchApp, proceed, test } from './harness'

/*
 * The app asks Electron for light or dark (`nativeTheme.themeSource`), and Electron makes the
 * page's `prefers-color-scheme` say it. A window that is never shown, like every one of a test
 * run, does not pass the change on to its page. So the two halves are tested apart: the menu,
 * the file and the window's own color through the main process; what the page draws, through
 * the same media query, which Playwright can set.
 */

/** What a custom property of the page is set to right now. */
/**
 * A colour token as six hex digits, however the stylesheet writes it: the minified build shortens
 * `#ffffff` to `#fff` (IDE-186).
 */
const token = (page: Page, name: string): Promise<string> =>
  page.evaluate((property) => {
    const probe = document.createElement('span')
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(property).trim()
    document.body.append(probe)
    const channels = getComputedStyle(probe).color.match(/\d+/g) ?? []
    probe.remove()
    return `#${channels.slice(0, 3).map((each) => Number(each).toString(16).padStart(2, '0')).join('')}`
  }, name)

const pageBackground = (page: Page): Promise<string> =>
  page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)

const theme = (app: ElectronApplication): Promise<{ source: string; dark: boolean }> =>
  app.evaluate(({ nativeTheme }) => ({
    source: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors,
  }))

const windowBackground = (app: ElectronApplication): Promise<string> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBackgroundColor() ?? '')

const checkedItem = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(({ Menu }) =>
    ['system', 'light', 'dark'].filter(
      (name) => Menu.getApplicationMenu()?.getMenuItemById(`appearance-${name}`)?.checked,
    ),
  )

test('a test run is light, whatever the system is set to', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  expect(await theme(app)).toEqual({ source: 'light', dark: false })
  expect(await token(page, '--color-surface')).toBe('#ffffff')
  expect(await windowBackground(app)).toBe('#F4F5F8')
  expect(await checkedItem(app)).toEqual(['light'])
  expect(errors).toEqual([])
})

test('the menu sets light, dark or the system, and the app remembers it', async ({ endurance }) => {
  const { app, page, userData, tempDir, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  expect(existsSync(join(userData, 'appearance.json'))).toBe(false)

  await clickMenu(app, 'appearance-dark')
  expect(await theme(app)).toEqual({ source: 'dark', dark: true })
  await expect.poll(() => windowBackground(app)).toBe('#262626')
  expect(await checkedItem(app)).toEqual(['dark'])
  expect(JSON.parse(readFileSync(join(userData, 'appearance.json'), 'utf8'))).toEqual({
    appearance: 'dark',
  })

  await clickMenu(app, 'appearance-light')
  expect(await theme(app)).toEqual({ source: 'light', dark: false })
  await expect.poll(() => windowBackground(app)).toBe('#F4F5F8')

  await clickMenu(app, 'appearance-system')
  expect((await theme(app)).source).toBe('system')
  expect(await checkedItem(app)).toEqual(['system'])

  // Dark again, and the app is started anew: it starts dark, and says so in the menu.
  await clickMenu(app, 'appearance-dark')
  await answerQuestions(app, proceed)
  await app.close()
  const next = await launchApp(userData, join(tempDir, 'zsh'))
  try {
    await expect(next.page.getByTestId('start-screen')).toBeVisible()
    expect(await theme(next.app)).toEqual({ source: 'dark', dark: true })
    expect(await windowBackground(next.app)).toBe('#262626')
    expect(await checkedItem(next.app)).toEqual(['dark'])
  } finally {
    await answerQuestions(next.app, proceed)
    await next.app.close()
  }
  expect(errors).toEqual([])
})

test('the page draws the dark palette while the scheme is dark, and the light one again after', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  expect(await token(page, '--color-surface')).toBe('#ffffff')
  expect(await pageBackground(page)).toBe('rgb(244, 245, 248)')

  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await token(page, '--color-surface')).toBe('#1e1e1e')
  expect(await token(page, '--color-text')).toBe('#e8e8e8')
  expect(await token(page, '--color-accent')).toBe('#8aa3f3')
  expect(await pageBackground(page)).toBe('rgb(38, 38, 38)')
  // Native controls and scrollbars are drawn dark too.
  expect(
    await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
  ).toBe('light dark')

  await page.emulateMedia({ colorScheme: 'light' })
  expect(await token(page, '--color-surface')).toBe('#ffffff')
  expect(await pageBackground(page)).toBe('rgb(244, 245, 248)')
  expect(errors).toEqual([])
})

test('the terminal follows light and dark while it is open', async ({ endurance }) => {
  const { page, openProjects, errors } = endurance
  await openProjects('weather')
  const terminal = page
    .getByTestId('terminal-pane')
    .filter({ visible: true })
    .locator('.xterm')
    .filter({ visible: true })
    .first()
  await expect(terminal).toBeVisible()
  // The terminal draws on a canvas, so it notes the ground of its theme (`data-ground`).
  await expect(terminal).toHaveAttribute('data-ground', '#FFFFFF')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(terminal).toHaveAttribute('data-ground', '#1E1E1E')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect(terminal).toHaveAttribute('data-ground', '#FFFFFF')
  expect(errors).toEqual([])
})
