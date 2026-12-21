import type { Locator, Page } from '@playwright/test'
import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'

const railButton = (page: Page): Locator => page.getByTestId('toggle-worktrees')
const badge = (page: Page): Locator => page.getByTestId('worktree-count')
const windowOf = (page: Page): Locator => page.getByTestId('worktrees-window')
const rows = (page: Page): Locator => windowOf(page).getByTestId('worktree-row')
const groups = (page: Page): Locator => windowOf(page).getByTestId('worktree-group')
const branchRows = (page: Page): Locator => windowOf(page).getByRole('option')
const search = (page: Page): Locator => windowOf(page).getByRole('textbox', { name: 'Zweig suchen' })
const failure = (page: Page): Locator => windowOf(page).getByTestId('worktrees-failure')
const head = (root: string): string => git(root, 'rev-parse', '--abbrev-ref', 'HEAD')

const base = { 'a.txt': 'a: main\n', 'b.txt': 'b: main\n' }

function branchWith(root: string, name: string): void {
  git(root, 'switch', '--quiet', '--create', name)
  write(root, 'a.txt', `a: ${name}\n`)
  git(root, 'commit', '--quiet', '--all', '--message', name)
  git(root, 'switch', '--quiet', 'main')
}

test('shows every worktree and branch in a window from the rail, and follows the repository', async ({
  endurance,
}) => {
  const { page, errors, tempDir } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'feature/alpha')
  const fixLogin = join(tempDir, 'copies', 'fix-login')
  git(root, 'worktree', 'add', '--quiet', fixLogin, '-b', 'claude/fix-login')
  const locked = join(tempDir, 'copies', 'locked-one')
  git(root, 'worktree', 'add', '--quiet', '--detach', locked)
  git(root, 'worktree', 'lock', locked)
  write(fixLogin, 'a.txt', 'a: edited in the copy\n')
  await openFolders(endurance, root)

  // The button at the foot of the rail carries the number of copies.
  await expect(railButton(page)).toBeVisible()
  await expect(badge(page)).toHaveText('2')

  await railButton(page).click()
  await expect(windowOf(page)).toBeVisible()
  await expect(windowOf(page)).toContainText('Zweige und Kopien')
  await expect(page.getByTestId('window-subtitle')).toContainText('2 Kopien')
  await expect(rows(page)).toHaveCount(3)

  // The project's own folder first, then the copies, with what is known of each.
  await expect(rows(page).nth(0)).toContainText('Projektordner')
  await expect(rows(page).nth(0)).toContainText('main')
  await expect(rows(page).nth(0)).toContainText('hier geöffnet')
  const fix = rows(page).filter({ hasText: 'fix-login' })
  await expect(fix).toContainText('claude/fix-login')
  await expect(fix).toContainText('nicht von Endurance angelegt')
  await expect(fix).toContainText('1 Änderung')
  await expect(fix).not.toContainText('gesperrt')
  const lockedRow = rows(page).filter({ hasText: 'locked-one' })
  await expect(lockedRow).toContainText('auf keinem Zweig')
  await expect(lockedRow).toContainText('gesperrt')
  await expect(rows(page).nth(0)).toContainText('keine Änderungen')

  // The branches below: the one of a copy names that copy and cannot be picked.
  await expect(branchRows(page)).toHaveText([
    /^claude\/fix-login\s*in Kopie „fix-login“\s*$/,
    /^feature\/alpha\s*$/,
    /^main\s*ausgecheckt\s*$/,
  ])
  await expect(branchRows(page).first()).toHaveAttribute('aria-disabled', 'true')
  // Disabled for assistive technology, but a click still has to be answered.
  await branchRows(page).first().click({ force: true })
  await expect(failure(page)).toContainText('in einer anderen Kopie ausgecheckt')
  expect(head(root)).toBe('main')

  // The list follows the repository while the window is open.
  git(root, 'worktree', 'add', '--quiet', '--detach', join(tempDir, 'copies', 'later'))
  // Three foreign copies in one folder are one row from now on.
  await expect(groups(page)).toContainText('3 weitere Kopien in copies')
  await expect(rows(page)).toHaveCount(1)
  await expect(badge(page)).toHaveText('3')
  await expect(page.getByTestId('window-subtitle')).toContainText('3 Kopien')

  // Switching branches keeps the window open: it is meant to stay beside the work.
  await search(page).fill('alpha')
  await branchRows(page).first().click()
  await expect.poll(() => head(root)).toBe('feature/alpha')
  await expect(windowOf(page)).toBeVisible()
  await expect(rows(page).nth(0)).toContainText('feature/alpha')
  await expect(page.getByTestId('git-branch')).toHaveText('feature/alpha')
  expect(errors).toEqual([])
})

test('lists the worktrees as a named grid whose rows have a name and say which one is chosen (IDE-173)', async ({
  endurance,
}) => {
  const { page, errors, tempDir } = endurance
  const root = createRepository(endurance, 'weather', base)
  git(root, 'worktree', 'add', '--quiet', join(tempDir, 'copies', 'fix-login'), '-b', 'claude/fix-login')
  await openFolders(endurance, root)
  await railButton(page).click()
  await expect(rows(page)).toHaveCount(2)

  const grid = windowOf(page).getByRole('grid', { name: 'Kopien (Worktrees)' })
  await expect(grid).toBeVisible()
  const fix = grid.getByRole('row', { name: 'fix-login claude/fix-login' })
  await expect(fix).toHaveAttribute('aria-selected', 'false')
  await expect(fix).not.toHaveAttribute('aria-current', /.*/)
  // Exactly one stop in the tab order, and the buttons of a row lie in its cells.
  await expect(grid.locator('[role="row"][tabindex="0"]')).toHaveCount(1)
  await fix.click()
  await expect(fix).toHaveAttribute('aria-selected', 'true')
  await expect(rows(page).first()).toHaveAttribute('aria-selected', 'false')
  await expect(fix.getByRole('gridcell').getByRole('button', { name: 'Als Projekt öffnen' })).toBeVisible()
  expect(errors).toEqual([])
})

test('asks before a switch that can cost something, with the same answers as the branch list', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'feature/alpha')
  write(root, 'b.txt', 'b: edited\n')
  await openFolders(endurance, root)
  await railButton(page).click()
  await expect(windowOf(page)).toBeVisible()
  await expect(branchRows(page)).toHaveCount(2)

  await branchRows(page).filter({ hasText: 'feature/alpha' }).click()
  const question = windowOf(page).getByRole('group', { name: /wechseln\?/ })
  await expect(question).toBeVisible()
  await expect(question.getByTestId('branch-warning-uncommitted')).toContainText('1 Änderung')
  await expect(question.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
  expect(head(root)).toBe('main')

  // Escape answers with "Abbrechen"; the window stays.
  await page.keyboard.press('Escape')
  await expect(question).toHaveCount(0)
  await expect(windowOf(page)).toBeVisible()
  expect(head(root)).toBe('main')

  await branchRows(page).filter({ hasText: 'feature/alpha' }).click()
  await windowOf(page).getByRole('button', { name: 'Trotzdem wechseln' }).click()
  await expect.poll(() => head(root)).toBe('feature/alpha')
  await expect(windowOf(page)).toBeVisible()
  expect(errors).toEqual([])
})

test('creates a branch from the footer, and takes many foreign copies into one row', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  appendFileSync(join(root, '.git', 'info', 'exclude'), '.claude/\n')
  for (const name of ['one', 'two', 'three']) {
    git(root, 'worktree', 'add', '--quiet', '--detach', join(root, '.claude', 'worktrees', name))
  }
  git(root, 'worktree', 'lock', join(root, '.claude', 'worktrees', 'two'))
  await openFolders(endurance, root)
  await railButton(page).click()

  await expect(groups(page)).toHaveCount(1)
  await expect(groups(page)).toContainText('3 Kopien von Claude Code')
  await expect(groups(page)).toContainText('1 gesperrt')
  await expect(rows(page)).toHaveCount(1)

  await groups(page).getByRole('button', { name: 'Einzeln zeigen' }).click()
  await expect(rows(page)).toHaveCount(4)
  await groups(page).getByRole('button', { name: 'Zusammenfassen' }).click()
  await expect(rows(page)).toHaveCount(1)

  await windowOf(page).getByRole('button', { name: 'Neuer Zweig …' }).click()
  const name = windowOf(page).getByRole('textbox', { name: 'Name des neuen Zweigs' })
  await expect(name).toBeFocused()
  await name.fill('feature/new')
  await page.keyboard.press('Enter')
  await expect.poll(() => head(root)).toBe('feature/new')
  await expect(branchRows(page).filter({ hasText: 'feature/new' })).toHaveAttribute(
    'aria-current',
    'true',
  )
  expect(errors).toEqual([])
})

test('works by keyboard, can be pinned, and closes with Escape', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'feature/alpha')
  await openFolders(endurance, root)

  await railButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(windowOf(page)).toBeVisible()
  // The focus is in the window, on the first row; the arrows go on to the branches.
  await expect(rows(page).first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(search(page)).toBeFocused()
  // The branches are read a moment after the window opens.
  await expect(branchRows(page)).toHaveCount(2)
  await page.keyboard.press('ArrowDown')
  await expect(branchRows(page).first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(search(page)).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(windowOf(page)).toHaveCount(0)
  await expect(railButton(page)).toBeFocused()

  // Pinned, it does not close when the work goes on beside it.
  await railButton(page).click()
  await windowOf(page).getByRole('button', { name: 'Anheften' }).click()
  await expect(windowOf(page).getByRole('button', { name: 'Anheften' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByTestId('toggle-terminal').click()
  await expect(windowOf(page)).toBeVisible()
  expect(errors).toEqual([])
})

test('keeps everything inside the window at its smallest width, with long names (IDE-156)', async ({
  endurance,
}) => {
  const { page, errors, tempDir } = endurance
  const root = createRepository(endurance, 'weather', base)
  const longName = `copy-${'x'.repeat(75)}`
  const copy = join(tempDir, 'copies', longName)
  git(root, 'worktree', 'add', '--quiet', copy, '-b', 'claude/fix-login')
  git(root, 'worktree', 'lock', copy)
  // A second copy whose folder is gone: "gesperrt" and "Ordner fehlt" stand in one row.
  const gone = join(tempDir, 'copies', `gone-${'y'.repeat(60)}`)
  git(root, 'worktree', 'add', '--quiet', gone, '-b', 'claude/gone')
  git(root, 'worktree', 'lock', gone)
  rmSync(gone, { recursive: true })
  await openFolders(endurance, root)
  await railButton(page).click()
  await expect(rows(page)).toHaveCount(3)
  await expect(windowOf(page).getByTestId('sizes-age')).toBeVisible()

  // The smallest width the window can be given by hand.
  await windowOf(page).evaluate((element) => {
    element.style.width = '360px'
  })
  await expect.poll(async () => (await windowOf(page).boundingBox())?.width).toBe(360)

  const outside = (): Promise<string[]> =>
    windowOf(page).evaluate((element) => {
      const edge = element.getBoundingClientRect().right
      const found: string[] = []
      for (const node of element.querySelectorAll<HTMLElement>('*')) {
        const box = node.getBoundingClientRect()
        if (box.width === 0 || box.height === 0) continue
        if (box.right > edge + 1) {
          found.push(`${node.tagName.toLowerCase()}.${node.className} "${node.textContent?.slice(0, 24)}"`)
        }
      }
      const body = element.querySelector<HTMLElement>('.body')
      if (body && body.scrollWidth > body.clientWidth) found.push('body scrolls sideways')
      return found
    })
  expect(await outside()).toEqual([])

  // The long hint ends with "…"; the name of the branch is still there in full.
  const copyBranch = branchRows(page).filter({ hasText: 'claude/fix-login' })
  const hint = copyBranch.locator('.hint')
  const label = copyBranch.locator('.branch-name')
  const clipped = (locator: Locator): Promise<boolean> =>
    locator.evaluate((element) => element.scrollWidth > element.clientWidth)
  expect(await clipped(hint)).toBe(true)
  expect(await clipped(label)).toBe(false)
  await expect(label).toHaveText('claude/fix-login')
  expect(errors).toEqual([])
})

test('has no button in a folder without a repository', async ({ endurance }) => {
  const { page, errors } = endurance
  const folder = endurance.createFolder('plain')
  write(folder, 'a.txt', 'a\n')
  await openFolders(endurance, folder)
  await expect(page.getByTestId('toggle-git-log')).toBeVisible()
  await expect(railButton(page)).toHaveCount(0)
  expect(errors).toEqual([])
})
