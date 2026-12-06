import type { Locator, Page } from '@playwright/test'
import { createRepository, expect, openFolders, test, write } from './git-fixtures'

/**
 * A row of the file tree, by the name of its file or folder: the name starts the label, and a
 * comma, or a space and the word of a change, may follow.
 */
const row = (page: Page, name: string): Locator =>
  page
    .getByTestId('area-files')
    .getByRole('treeitem', { name: new RegExp(`^${name.replace('.', '\\.')}(,| |$)`) })

const nameColor = (locator: Locator): Promise<string> =>
  locator.locator('.name').evaluate((element) => getComputedStyle(element).color)

test('shows what git ignores as dimmed in the file tree, and follows .gitignore', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'ignoring', {
    '.gitignore': 'node_modules/\nsecret.env\n',
    'README.md': 'readme\n',
    'src/a.ts': 'export const a = 1\n',
  })
  write(root, 'node_modules/pkg/index.js', 'x\n')
  write(root, 'secret.env', 'KEY=1\n')
  write(root, 'src/new.ts', 'export const b = 2\n')

  await openFolders(endurance, root)

  const modules = row(page, 'node_modules')
  const secret = row(page, 'secret.env')
  const readme = row(page, 'README.md')
  await expect(modules).toHaveAttribute('data-ignored', '')
  await expect(secret).toHaveAttribute('data-ignored', '')
  await expect(readme).not.toHaveAttribute('data-ignored', '')

  // Not only by color: the tooltip and the name for screen readers say it.
  await expect(modules).toHaveAttribute('title', 'node_modules, von Git ignoriert')
  await expect(modules).toHaveAccessibleName('node_modules, von Git ignoriert')
  await expect(readme).not.toHaveAttribute('title', /ignoriert/)
  expect(await nameColor(modules)).not.toBe(await nameColor(readme))

  // Ignored folders stay in the tree and unfold; what is below is ignored too, without git
  // having listed it.
  await modules.click()
  await expect(modules).toHaveAttribute('aria-expanded', 'true')
  const pkg = row(page, 'pkg')
  await expect(pkg).toHaveAttribute('data-ignored', '')
  await pkg.click()
  await expect(row(page, 'index.js')).toHaveAttribute('data-ignored', '')

  // A new file that git does not ignore is a change, not ignored.
  const src = row(page, 'src')
  if ((await src.getAttribute('aria-expanded')) === 'false') await src.click()
  await expect(row(page, 'new.ts')).toBeVisible()
  await expect(row(page, 'new.ts')).not.toHaveAttribute('data-ignored', '')

  // The marking follows .gitignore.
  write(root, '.gitignore', 'secret.env\n')
  await expect(modules).not.toHaveAttribute('data-ignored', '')
  await expect(row(page, 'pkg')).not.toHaveAttribute('data-ignored', '')
  await expect(secret).toHaveAttribute('data-ignored', '')
  write(root, '.gitignore', 'node_modules/\n')
  await expect(modules).toHaveAttribute('data-ignored', '')
  await expect(secret).not.toHaveAttribute('data-ignored', '')

  expect(errors).toEqual([])
})

test('marks nothing in a folder that is no repository', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = endurance.createFolder('plain')
  write(root, '.gitignore', 'a.txt\n')
  write(root, 'a.txt', 'a\n')

  await openFolders(endurance, root)

  await expect(row(page, 'a.txt')).toBeVisible()
  await expect(page.locator('[data-ignored]')).toHaveCount(0)
  expect(errors).toEqual([])
})
