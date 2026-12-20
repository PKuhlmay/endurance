// Where the focus is after an action that takes away the element that had it (IDE-171).
import type { Locator, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

const tabs = (page: Page): Locator => page.getByTestId('area-project-tabs')
const tab = (page: Page, name: string): Locator => tabs(page).getByRole('tab', { name, exact: true })

/** What has the focus, in a form that tells the page itself from an element. */
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement
    if (element === null || element === document.body) return 'body'
    return `${element.tagName.toLowerCase()}:${element.getAttribute('role') ?? ''}:${element.textContent?.slice(0, 20) ?? ''}`
  })

test('puts the focus on the project tab or into the file tree once the first project is open', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('alpha')
  await expect(tab(page, 'alpha')).toBeVisible()

  await expect.poll(() => focused(page)).not.toBe('body')
  // On the tab, or inside the file tree: either is a place to go on from.
  const where = await page.evaluate(() => {
    const element = document.activeElement
    return element?.closest('[data-testid="area-files"]') ? 'files' : element?.getAttribute('role')
  })
  expect(['tab', 'files']).toContain(where)
  expect(errors).toEqual([])
})

test('keeps the focus on a tab when a project is closed by its ×', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('alpha', 'beta')
  await tab(page, 'beta').click()
  await tab(page, 'beta').hover()
  await page.getByTitle('beta schließen').click()
  await expect(tab(page, 'beta')).toHaveCount(0)

  await expect.poll(() => focused(page)).not.toBe('body')
  await expect(tab(page, 'alpha')).toBeFocused()
  expect(errors).toEqual([])
})

test('lets the focus follow into the problem list when it takes the place of the file tree', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('alpha')
  writeFileSync(join(root, 'a.ts'), 'export const a = 1\n')
  const rail = page.getByRole('button', { name: 'Probleme' })
  await expect(rail).toBeVisible()
  const row = page.getByTestId('area-files').getByRole('treeitem').first()
  await row.focus()

  // A script click does not move the focus the way a press does: it stays in the tree, which the
  // problem list then makes inert.
  await rail.evaluate((button: HTMLElement) => button.click())
  await expect(page.getByTestId('problem-list')).toBeVisible()
  await expect.poll(() => focused(page)).not.toBe('body')
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid="area-files"]') !== null)).toBe(
    true,
  )
  expect(errors).toEqual([])
})
