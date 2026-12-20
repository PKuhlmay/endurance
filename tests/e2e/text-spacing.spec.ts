import type { Locator, Page } from '@playwright/test'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'

// WCAG 1.4.12 (text spacing): with the values the criterion names for line, letter, word and
// paragraph spacing, the text of a row of a list stays inside its row (IDE-175).

const spacing = `
  * {
    line-height: 1.5 !important;
    letter-spacing: 0.12em !important;
    word-spacing: 0.16em !important;
  }
  p { margin-bottom: 2em !important; }
`

/** What of a row sticks out of it, above or below, in px; nothing, if the list is fine. */
const overflowing = (rows: Locator): Promise<string[]> =>
  rows.evaluateAll((items) =>
    items.flatMap((item) => {
      const box = item.getBoundingClientRect()
      const out: string[] = []
      if (item.scrollHeight > item.clientHeight + 1) {
        out.push(`${item.getAttribute('data-id') ?? 'row'}: scrolls ${item.scrollHeight}/${item.clientHeight}`)
      }
      for (const part of item.querySelectorAll('*')) {
        if (part.children.length > 0 && part.tagName !== 'SPAN') continue
        const at = part.getBoundingClientRect()
        if (at.height === 0) continue
        if (at.top < box.top - 1 || at.bottom > box.bottom + 1) {
          out.push(`${part.tagName.toLowerCase()} ${Math.round(at.top - box.top)}..${Math.round(at.bottom - box.top)} of ${Math.round(box.height)}`)
        }
      }
      return out
    }),
  )

const rowsOf = (page: Page, area: string, role: string): Locator =>
  page.getByTestId(area).getByRole(role as 'option')

test('keeps the text of the rows of changes and history inside their rows', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', {
    'app/composables/useForecast.ts': 'export const hours = 1\n',
    'README.md': 'weather\n',
  })
  for (const subject of ['[TASK] WS-1 - A first commit', '[TASK] WS-2 - A second commit']) {
    write(root, 'README.md', `${subject}\n`)
    git(root, 'add', '--all')
    git(root, 'commit', '--quiet', `--message=${subject}`)
  }
  write(root, 'app/composables/useForecast.ts', 'export const hours = 2\n')
  write(root, 'tests/unit/useForecast.spec.ts', 'test\n')
  await openFolders(endurance, root)
  await expect(rowsOf(page, 'area-git-log', 'option')).not.toHaveCount(0)
  await expect(rowsOf(page, 'area-changes', 'treeitem')).not.toHaveCount(0)

  await page.addStyleTag({ content: spacing })

  expect(await overflowing(rowsOf(page, 'area-git-log', 'option'))).toEqual([])
  expect(await overflowing(rowsOf(page, 'area-changes', 'treeitem'))).toEqual([])
  expect(errors).toEqual([])
})

// The rows have a fixed height (the lists are drawn by index). With a user style sheet that asks
// for more than the criterion does, text that does not fit is cut at the edge of its row and does
// not run into the next one.
test('cuts the text of a row at its edge when a style sheet asks for far more line height', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = createRepository(endurance, 'weather', { 'README.md': 'weather\n' })
  write(root, 'README.md', 'changed\n')
  await openFolders(endurance, root)
  await expect(rowsOf(page, 'area-git-log', 'option')).not.toHaveCount(0)
  await expect(rowsOf(page, 'area-changes', 'treeitem')).not.toHaveCount(0)

  await page.addStyleTag({ content: spacing.replace('1.5', '2.5') })

  for (const [area, role] of [
    ['area-git-log', 'option'],
    ['area-changes', 'treeitem'],
  ] as const) {
    const clipped = await rowsOf(page, area, role).evaluateAll((items) =>
      items.map((item) => getComputedStyle(item).overflowY),
    )
    expect(clipped.length).toBeGreaterThan(0)
    expect(new Set(clipped)).toEqual(new Set(['hidden']))
  }
})
