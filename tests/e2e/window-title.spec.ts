import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

// The window is titled by the file and the project in front, never by a path (IDE-175).

const windowTitle = (app: import('@playwright/test').ElectronApplication): Promise<string | undefined> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle())

test('titles the window by the file and the project, and follows both', async ({ endurance }) => {
  const { app, page, errors } = endurance
  expect(await windowTitle(app)).toBe('Endurance')
  const weather = endurance.createFolder('weather')
  writeFileSync(join(weather, 'main.ts'), 'export const weather = 1\n')
  writeFileSync(join(weather, 'other.ts'), 'export const other = 1\n')
  endurance.createFolder('cash')
  await endurance.openProjects('weather', 'cash')
  await page.getByRole('tab', { name: 'weather', exact: true }).click()

  await expect.poll(() => windowTitle(app)).toBe('weather — Endurance')

  await page.getByRole('tree').getByRole('treeitem', { name: 'main.ts', exact: true }).click()
  await expect.poll(() => windowTitle(app)).toBe('main.ts — weather — Endurance')
  await page.getByRole('tree').getByRole('treeitem', { name: 'other.ts', exact: true }).click()
  await expect.poll(() => windowTitle(app)).toBe('other.ts — weather — Endurance')
  expect(await page.title()).not.toContain('/')

  await page.getByRole('tab', { name: 'cash', exact: true }).click()
  await expect.poll(() => windowTitle(app)).toBe('cash — Endurance')
  expect(errors).toEqual([])
})
