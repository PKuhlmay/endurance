import type { Locator, Page } from '@playwright/test'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRepository, expect, git, openFolders, test } from './git-fixtures'

const railButton = (page: Page): Locator => page.getByTestId('toggle-worktrees')
const windowOf = (page: Page): Locator => page.getByTestId('worktrees-window')
const rows = (page: Page): Locator => windowOf(page).getByTestId('worktree-row')
const sizeOf = (row: Locator): Locator => row.getByTestId('worktree-size')
const subtitle = (page: Page): Locator => page.getByTestId('window-subtitle')
const age = (page: Page): Locator => windowOf(page).getByTestId('sizes-age')
const remeasure = (page: Page): Locator => windowOf(page).getByTestId('sizes-remeasure')

test('shows the disk space of each copy, the sum, and measures again on request', async ({
  endurance,
}) => {
  const { page, errors, tempDir } = endurance
  const root = createRepository(endurance, 'weather', { 'a.txt': 'a\n' })
  const copy = join(tempDir, 'copies', 'fix-login')
  git(root, 'worktree', 'add', '--quiet', copy, '-b', 'claude/fix-login')
  // A file of a known size: 6 MB are "6,3 MB" in the decimal units of the Finder.
  writeFileSync(join(copy, 'big.bin'), Buffer.alloc(6 * 1024 * 1024))
  await openFolders(endurance, root)

  await railButton(page).click()
  await expect(windowOf(page)).toBeVisible()

  const copyRow = rows(page).filter({ hasText: 'fix-login' })
  await expect(sizeOf(copyRow)).toHaveText(/^6,[3-4] MB$/)
  await expect(sizeOf(rows(page).first())).toHaveText(/^\d+ KB$/)
  // The sum is there once every row has its value; the copy is a stranger, so its bar differs.
  await expect(subtitle(page)).toHaveText(/^1 Kopie · 6,\d MB belegt$/)
  await expect(copyRow.locator('.fill--foreign')).toHaveCount(1)
  await expect(rows(page).first().locator('.fill--foreign')).toHaveCount(0)
  await expect(age(page)).toHaveText('Größen gemessen gerade eben')

  // Measuring again picks up what changed since.
  writeFileSync(join(copy, 'more.bin'), Buffer.alloc(4 * 1024 * 1024))
  await expect(remeasure(page)).toBeEnabled()
  await remeasure(page).click()
  await expect(sizeOf(copyRow)).toHaveText(/^10,[4-6] MB$/)
  expect(errors).toEqual([])
})

test('counts a copy that lies inside the project once, and says "nicht gefunden" for a missing one', async ({
  endurance,
}) => {
  const { page, errors, tempDir } = endurance
  const root = createRepository(endurance, 'weather', { 'a.txt': 'a\n' })
  const inside = join(root, '.claude', 'worktrees', 'agent-1')
  git(root, 'worktree', 'add', '--quiet', '--detach', inside)
  writeFileSync(join(inside, 'big.bin'), Buffer.alloc(8 * 1024 * 1024))
  const gone = join(tempDir, 'copies', 'gone')
  git(root, 'worktree', 'add', '--quiet', '--detach', gone)
  rmSync(gone, { recursive: true })
  await openFolders(endurance, root)

  await railButton(page).click()

  await expect(sizeOf(rows(page).filter({ hasText: 'agent-1' }))).toHaveText(/^8,[4-5] MB$/)
  // The 8 MB are not in the project's own row, which holds the repository only.
  await expect(sizeOf(rows(page).first())).toHaveText(/^\d+ KB$/)
  await expect(sizeOf(rows(page).filter({ hasText: 'gone' }))).toHaveText('nicht gefunden')
  await expect(subtitle(page)).toHaveText(/^2 Kopien · 8,\d MB belegt \(ohne 1 Kopie\)$/)
  expect(errors).toEqual([])
})
