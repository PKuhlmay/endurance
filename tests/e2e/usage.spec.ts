import { expect, test } from './harness'
import { onMac } from './platform'

test('shows the memory and CPU of the whole app at the right end of the status bar', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  const usage = page.getByTestId('area-status-bar').getByTestId('usage')
  await expect(usage).toHaveText(/^\d+ MB · \d+ % CPU$|^\d+,\d GB · \d+ % CPU$/)

  // Electron alone is well over 50 MB, and a value above a few GB would mean a wrong unit.
  const text = (await usage.textContent()) ?? ''
  const megabytes = text.includes('GB')
    ? Number(text.split(' ')[0]?.replace(',', '.')) * 1024
    : Number(text.split(' ')[0])
  expect(megabytes).toBeGreaterThan(50)
  expect(megabytes).toBeLessThan(8 * 1024)

  // It is the last item of the bar, in the right one of its two groups.
  const last = await page
    .getByTestId('area-status-bar')
    .evaluate((bar) => bar.lastElementChild?.lastElementChild?.getAttribute('data-testid'))
  expect(last).toBe('usage')

  // The shell of the project's terminal is a child process: it must be in the count.
  await expect(usage).toHaveAttribute('title', /Terminals und Programme: [1-9]\d* Prozess/)
  expect(errors).toEqual([])
})

test('opens the history and the biggest processes above the usage item, and closes them again', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  const usage = page.getByTestId('area-status-bar').getByTestId('usage')
  const popover = page.getByTestId('usage-popover')
  await expect(usage).toHaveText(/ MB · | GB · /)
  await expect(popover).toBeHidden()

  // By keyboard: the item is a button.
  await usage.focus()
  await page.keyboard.press('Enter')
  await expect(popover).toBeVisible()
  await expect(popover.getByRole('heading', { name: 'Speicher und CPU der App' })).toBeVisible()

  // Above the status bar, ending at the item.
  const box = await popover.boundingBox()
  const bar = await page.getByTestId('area-status-bar').boundingBox()
  const item = await usage.boundingBox()
  if (box === null || bar === null || item === null) throw new Error('no layout box')
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y)
  expect(box.x + box.width).toBeGreaterThan(item.x)
  expect(box.x + box.width).toBeLessThanOrEqual(item.x + item.width + 1)

  // Two samples make a line: the charts are drawn, with the stack of the memory in three bands.
  const memory = popover.getByTestId('usage-memory-chart')
  await expect(memory).toBeVisible()
  await expect(memory.locator('path.area')).toHaveCount(3, { timeout: 20_000 })
  await expect(popover.getByTestId('usage-cpu-chart').locator('path.line')).toHaveCount(1)
  const bands = await memory.locator('path.area').evaluateAll((paths) =>
    paths.map((path) => path.getAttribute('d') ?? ''),
  )
  for (const d of bands) expect(d).toMatch(/^M[\d. ]+L[\d. L]+Z$/)
  await expect(popover.getByText('vor 10 Min').first()).toBeVisible()
  await expect(popover.getByText(/^Max\. /).first()).toBeVisible()

  // The process list names what runs: the main process, a window, and the shell of the terminal.
  const names = popover.getByTestId('usage-process').locator('td.name')
  await expect(names.filter({ hasText: 'Hauptprozess' })).toHaveCount(1)
  await expect(names.filter({ hasText: 'Fenster (Renderer)' })).toHaveCount(1)
  await expect(names.filter({ hasText: 'zsh' })).toHaveCount(1)
  const row = popover.getByTestId('usage-process').first()
  await expect(row.locator('td').nth(1)).toHaveText(/^\d+ MB$|^\d+,\d GB$/)
  await expect(row.locator('td').nth(2)).toHaveText(/^\d+ %$/)
  // The footnote says which memory this is.
  await expect(popover.getByTestId('usage-note')).toContainText(onMac ? 'Aktivitätsanzeige' : 'PSS')

  // Esc closes it, and the focus is back on the item.
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await expect(usage).toBeFocused()

  // A click outside closes it, too.
  await usage.click()
  await expect(popover).toBeVisible()
  await page.mouse.click(40, 120)
  await expect(popover).toBeHidden()
  expect(errors).toEqual([])
})
