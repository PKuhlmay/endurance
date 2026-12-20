// What a screen reader is told without the focus moving (IDE-172).
import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

const quickOpen = (page: Page) => page.getByRole('dialog', { name: 'Datei suchen' })
const polite = (page: Page) => page.getByTestId('live-polite')

test('says the number of hits in the live region inside the open dialog, once typing pauses', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('alpha')
  writeFileSync(join(root, 'alpha.ts'), '')
  writeFileSync(join(root, 'beta.ts'), '')
  await expect(page.getByRole('treeitem', { name: 'beta.ts' })).toBeVisible()

  await page.keyboard.press('ControlOrMeta+p')
  await expect(quickOpen(page)).toBeVisible()
  await page.keyboard.type('beta')

  await expect(polite(page)).toHaveText('1 Treffer')
  // A modal dialog makes the rest of the page inert: the region has to be inside of it.
  await expect(quickOpen(page).getByTestId('live-polite')).toHaveCount(1)

  await page.keyboard.type('zzz')
  await expect(polite(page)).toHaveText('Keine Treffer')
  expect(errors).toEqual([])
})
