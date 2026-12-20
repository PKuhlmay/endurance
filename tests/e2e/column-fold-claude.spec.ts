import { anotherSession, expect, input, openSession, pane, projectTab, tab, test } from './claude-fixtures'

// A Claude session that is chosen unfolds the right column (IDE-175).
test('unfolds the right column for a session that is chosen from the status bar', async ({ claudes }) => {
  const { page, errors } = claudes
  await openSession(claudes, 'weather')
  await anotherSession(claudes, 2)
  await expect(tab(page, 'Sitzung 2')).toHaveAttribute('aria-selected', 'true')

  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.getByTestId('area-claude')).toBeHidden()
  await expect(page.getByTestId('toggle-right-column')).toHaveAttribute('aria-pressed', 'false')

  const summary = page.getByTestId('area-status-bar').getByTestId('claude-summary')
  await summary.getByRole('button').click()
  await page.getByTestId('sessions-window').getByTestId('session-entry').first().click()

  await expect(pane(page)).toBeVisible()
  await expect(page.getByTestId('toggle-right-column')).toHaveAttribute('aria-pressed', 'true')
  await expect(projectTab(page, 'weather')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  await expect(input(page)).toBeFocused()
  expect(errors).toEqual([])
})

test('keeps a session running in the folded column, and fits its terminal when it comes back', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const [, start] = await openSession(claudes, 'weather')
  await expect(input(page)).toBeFocused()
  const before = await page.getByTestId('area-claude').boundingBox()

  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.getByTestId('area-claude')).toBeHidden()
  process.kill(start.pid, 0)

  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(pane(page)).toBeVisible()
  const after = await page.getByTestId('area-claude').boundingBox()
  expect(after?.width).toBe(before?.width)
  expect(errors).toEqual([])
})
