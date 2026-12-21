import type { Locator, Page } from '@playwright/test'
import { renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'
import { onMac } from './platform'

/** The project tabs. The terminals of the project in front have tabs of their own. */
const projectTabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' })
const tab = (page: Page, name: string): Locator =>
  projectTabs(page).getByRole('tab', { name, exact: true })
const tabNames = (page: Page): Promise<string[]> =>
  projectTabs(page).getByRole('tab').allInnerTexts()
const addButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Weiteres Projekt öffnen' })
const openButton = (page: Page): Locator => page.getByRole('button', { name: 'Ordner öffnen …' })
const closeButton = (page: Page, name: string): Locator => page.getByTitle(`${name} schließen`)
const expectActive = async (page: Page, name: string): Promise<void> => {
  await expect(projectTabs(page).getByRole('tab', { selected: true })).toHaveText(name)
}

test('starts empty and opens the chosen folder as a project tab', async ({ endurance }) => {
  const { page, errors, createFolder, chooseInDialog, dialogRequests } = endurance
  await expect(page.getByTestId('start-screen')).toContainText('Noch keine zuletzt geöffneten Projekte.')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(0)
  const folder = createFolder('weather')
  await chooseInDialog([folder])

  await openButton(page).click()

  await expect(tab(page, 'weather')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'weather')).toHaveAttribute('title', folder)
  await expect(page.getByTestId('start-screen')).toHaveCount(0)
  for (const area of ['area-files', 'area-editor']) {
    await expect(page.getByTestId(area).locator('[data-project-id]'), area).toHaveCount(1)
  }
  const requests = await dialogRequests()
  expect(requests).toHaveLength(1)
  expect(requests[0]?.properties).toEqual(['openDirectory', 'multiSelections', 'createDirectory'])
  expect(requests[0]?.defaultPath).toBeUndefined()
  expect(errors).toEqual([])
})

test('stays as it is when the dialog is cancelled', async ({ endurance }) => {
  const { page, errors, chooseInDialog, dialogRequests, openProjects } = endurance
  await chooseInDialog([])
  await openButton(page).click()
  await expect.poll(async () => (await dialogRequests()).length).toBe(1)
  await expect(page.getByTestId('start-screen')).toBeVisible()
  await expect(page.locator('[data-notice]')).toHaveCount(0)

  await openProjects('weather')
  await chooseInDialog([])
  await addButton(page).click()

  await expect.poll(async () => (await dialogRequests()).length).toBe(3)
  expect(await tabNames(page)).toEqual(['weather'])
  expect(errors).toEqual([])
})

test('opens further projects with "+", also several at once', async ({ endurance }) => {
  const { page, openProjects } = endurance
  await openProjects('weather')

  await openProjects('cash', 'photos')

  expect(await tabNames(page)).toEqual(['weather', 'cash', 'photos'])
  await expectActive(page, 'cash')
})

test('activates the tab when its folder is opened again', async ({ endurance }) => {
  const { page, tempDir, chooseInDialog, dialogRequests, openProjects } = endurance
  const [weather = ''] = await openProjects('weather', 'cash')
  const alias = join(tempDir, 'alias')
  symlinkSync(weather, alias)

  // Only the file system of a Mac takes another case for the same folder.
  const spellings = [weather, alias, ...(onMac ? [join(tempDir, 'projects', 'WEATHER')] : [])]
  for (const spelling of spellings) {
    await tab(page, 'cash').click()
    await chooseInDialog([spelling])
    await addButton(page).click()

    await expectActive(page, 'weather')
    expect(await tabNames(page)).toEqual(['weather', 'cash'])
  }
  expect(await dialogRequests()).toHaveLength(spellings.length + 1)
})

test('says which folder could not be opened', async ({ endurance }) => {
  const { page, tempDir, createFolder, chooseInDialog, openProjects } = endurance
  const missing = join(tempDir, 'missing')
  await chooseInDialog([missing])

  await openButton(page).click()

  const message = `Ordner konnte nicht geöffnet werden: ${missing}. Es gibt ihn nicht mehr.`
  await expect(page.locator('[data-notice]')).toContainText(message)

  // The same message in the workbench, until something works again or it is dismissed.
  await chooseInDialog([createFolder('weather'), missing])
  await addButton(page).or(openButton(page)).click()
  const inStatusBar = page.getByTestId('area-status-bar').getByTestId('project-error')
  await expect(inStatusBar).toContainText(message)
  await openProjects('cash')
  await expect(page.locator('[data-notice]')).toHaveCount(0)
})

test('keeps the view of a project as it was while another is in front', async ({ endurance }) => {
  const { page, errors, openProjects } = endurance
  await openProjects('weather')
  await openProjects('cash')
  await tab(page, 'weather').click()
  const files = page.getByTestId('area-files')
  const views = files.locator('[data-project-id]')
  await expect(views).toHaveCount(2)

  // Stand-in for what a file tree or terminal builds up: own DOM, scrolled somewhere.
  const weatherView = files.locator('[data-project-id]:not([inert])')
  const weatherId = await weatherView.getAttribute('data-project-id')
  const view = files.locator(`[data-project-id="${weatherId}"]`)
  await view.evaluate((element) => {
    const list = document.createElement('div')
    list.dataset.testid = 'filler'
    list.style.cssText = 'flex: 1; min-height: 0; overflow: auto'
    list.innerHTML = '<button style="display: block; height: 2000px">row</button>'
    element.append(list)
    list.scrollTop = 300
  })
  const filler = view.getByTestId('filler')

  await tab(page, 'cash').click()

  await expect(view).toBeHidden()
  await expect(view).toHaveAttribute('inert', '')
  await expect(files.locator('[data-project-id]:visible')).toHaveCount(1)
  // Hidden, but still laid out at full size, so it follows when the pane is resized.
  const separator = page.getByRole('separator', { name: 'Breite der linken Spalte' })
  await separator.press('End')
  const width = (locator: Locator): Promise<number> =>
    locator.evaluate((element) => element.getBoundingClientRect().width)
  await expect.poll(() => width(view)).toBe(480)
  // Nothing in a hidden view can take the focus.
  expect(
    await filler.locator('button').evaluate((button) => {
      button.focus()
      return document.activeElement === button
    }),
  ).toBe(false)

  await tab(page, 'weather').click()

  await expect(view).toBeVisible()
  await expect(view).not.toHaveAttribute('inert')
  expect(await filler.evaluate((element) => element.scrollTop)).toBe(300)
  expect(errors).toEqual([])
})

test('closes a project with its view, down to the start screen', async ({ endurance }) => {
  const { page, errors, openProjects } = endurance
  await openProjects('weather', 'cash')
  const views = page.getByTestId('area-files').locator('[data-project-id]')
  await expect(views, 'a view mounts when its project first comes to the front').toHaveCount(1)
  await tab(page, 'cash').click()
  await expect(views).toHaveCount(2)

  await closeButton(page, 'cash').click()

  await expectActive(page, 'weather')
  await expect(views).toHaveCount(1)
  expect(await page.evaluate(() => window.endurance.projects.list())).toMatchObject([
    { name: 'weather' },
  ])

  await closeButton(page, 'weather').click()

  await expect(page.getByTestId('start-screen')).toBeVisible()
  expect(await page.evaluate(() => window.endurance.projects.list())).toEqual([])
  await openProjects('weather')
  expect(errors).toEqual([])
})

test('closes the tab it is told to, not the active one', async ({ endurance }) => {
  const { page, openProjects } = endurance
  await openProjects('weather', 'cash', 'photos')

  await closeButton(page, 'photos').click()

  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  await expectActive(page, 'weather')
})

test('works the tabs with the keyboard', async ({ endurance }) => {
  const { page, errors, openProjects } = endurance
  await openProjects('weather', 'cash', 'photos')
  await expect(page.getByRole('tablist', { name: 'Offene Projekte' })).toBeVisible()

  // One stop in the tab order for all tabs, then the "+" button.
  await page.keyboard.press('Shift+Tab')
  await addButton(page).focus()
  await page.keyboard.press('Shift+Tab')
  await expect(tab(page, 'weather')).toBeFocused()
  await expect(tab(page, 'weather')).toHaveCSS('outline-style', 'solid')
  await expect(tab(page, 'weather')).toHaveAccessibleDescription(/(Entf|⌦) schließt das Projekt/)

  const press = async (key: string, expected: string): Promise<void> => {
    await page.keyboard.press(key)
    await expect(tab(page, expected), `${key} focuses ${expected}`).toBeFocused()
    await expectActive(page, expected)
  }
  await press('ArrowRight', 'cash')
  await press('ArrowRight', 'photos')
  await press('ArrowRight', 'weather')
  await press('ArrowLeft', 'photos')
  await press('Home', 'weather')
  await press('End', 'photos')
  // With a modifier, the key belongs to someone else.
  await page.keyboard.press('ControlOrMeta+ArrowLeft')
  await expectActive(page, 'photos')
  await press('ArrowLeft', 'cash')

  // Backspace does not close a project; only Delete does.
  await page.keyboard.press('Backspace')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(3)
  await press('Delete', 'photos')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  await press('Delete', 'weather')

  await page.keyboard.press('Delete')
  await expect(page.getByTestId('start-screen')).toBeVisible()
  expect(errors).toEqual([])
})

test('keeps every tab reachable when there are more than fit', async ({ endurance }) => {
  const { app, page, errors, openProjects } = endurance
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(960, 600))
  const names = Array.from({ length: 12 }, (_, index) => `project-number-${index + 1}`)
  await openProjects(...names)
  const strip = projectTabs(page)
  const first = tab(page, 'project-number-1')
  const last = tab(page, 'project-number-12')

  const scroll = (): Promise<{ left: number; hidden: number }> =>
    strip.evaluate((element) => ({
      left: element.scrollLeft,
      hidden: element.scrollWidth - element.clientWidth,
    }))
  expect((await scroll()).hidden, 'the tabs do not all fit').toBeGreaterThan(0)
  await expect(first).toBeInViewport({ ratio: 1 })
  await expect(last).not.toBeInViewport()

  // "+" and room to drag the window stay, whatever the number of tabs.
  await expect(addButton(page)).toBeInViewport({ ratio: 1 })
  const addBox = await addButton(page).boundingBox()
  expect((addBox?.x ?? 960) + (addBox?.width ?? 0)).toBeLessThanOrEqual(960 - 48)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(960)

  // Keyboard: the tab that gets activated scrolls into sight.
  await first.focus()
  await page.keyboard.press('End')
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(closeButton(page, 'project-number-12')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Home')
  await expect(first).toBeInViewport({ ratio: 1 })

  // Mouse wheel, which only turns up and down.
  await strip.hover()
  await page.mouse.wheel(0, 5000)
  await expect.poll(async () => (await scroll()).left).toBe((await scroll()).hidden)
  await expect(last).toBeInViewport({ ratio: 1 })
  await last.click()
  await expectActive(page, 'project-number-12')
  await page.mouse.wheel(0, -5000)
  await expect.poll(async () => (await scroll()).left).toBe(0)

  // A tab opened or activated by other means scrolls into sight too.
  await openProjects('one-more')
  await expect(tab(page, 'one-more')).toBeInViewport({ ratio: 1 })

  // A narrower window must not push the active tab out of sight.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1280, 800))
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1280)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(960, 600))
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)
  await expect(tab(page, 'one-more')).toBeInViewport({ ratio: 1 })
  expect(errors).toEqual([])
})

test('has its open projects again after the page reloads', async ({ endurance }) => {
  const { page, openProjects } = endurance
  await openProjects('weather', 'cash')

  await page.reload()

  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  expect(await tabNames(page)).toEqual(['weather', 'cash'])
  await expectActive(page, 'weather')
})

test('keeps its tab when the folder is renamed, and opens the new name as another', async ({
  endurance,
}) => {
  const { page, tempDir, chooseInDialog, openProjects } = endurance
  const [weather = ''] = await openProjects('weather')
  const climate = join(tempDir, 'projects', 'climate')
  renameSync(weather, climate)
  await chooseInDialog([climate])

  await addButton(page).click()

  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  await expectActive(page, 'climate')
})
