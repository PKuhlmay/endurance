import { version } from '../../package.json'
import { expect, test } from './harness'

test('shows the app info that the main process sends over the bridge', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await endurance.openProjects('demo')

  // The version is in the popover of the usage item, not in the status bar all the time (IDE-198).
  await page.getByTestId('usage').click()
  await expect(page.getByTestId('app-info')).toHaveText(`Endurance IDE · Version ${version}`)
  // The project in front names the window (IDE-175).
  await expect(page).toHaveTitle('demo — Endurance')
  expect(app.windows()).toHaveLength(1)
  expect(errors).toEqual([])
})

test('keeps its data in the folder from ENDURANCE_USER_DATA', async ({ endurance }) => {
  const { app, userData } = endurance

  expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData)
})
