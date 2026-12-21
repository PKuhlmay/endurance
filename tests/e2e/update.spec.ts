import type { ElectronApplication } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { clickMenu, expect, test } from './harness'
import { openedUrls, stubOpenExternal } from './path-support'

/*
 * IDE-188. The app under test is never packaged, so it never contacts GitHub: what is covered
 * here is the menu and the dialog around it. The flow with a new version is in
 * tests/unit/update-controller.test.ts.
 */

const menuItem = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, item) => {
    const found = Menu.getApplicationMenu()?.getMenuItemById(item)
    return found === null || found === undefined
      ? null
      : { label: found.label, type: found.type, checked: found.checked }
  }, id)

test('the menu has the two items for updates, and the switch is kept', async ({ endurance }) => {
  const { app, page, userData, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  expect(await menuItem(app, 'check-for-updates')).toMatchObject({ label: 'Nach Updates suchen…' })
  expect(await menuItem(app, 'auto-update')).toEqual({
    label: 'Automatisch nach Updates suchen',
    type: 'checkbox',
    checked: true,
  })
  expect(existsSync(join(userData, 'update.json'))).toBe(false)

  await clickMenu(app, 'auto-update')

  expect((await menuItem(app, 'auto-update'))?.checked).toBe(false)
  expect(JSON.parse(readFileSync(join(userData, 'update.json'), 'utf8'))).toMatchObject({ auto: false })
  expect(errors).toEqual([])
})

test('searching for updates in an app that is not installed says so, and OK closes it', async ({
  endurance,
}) => {
  const { app, page, userData, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  const dialog = page.getByTestId('update-dialog')
  await expect(dialog).toBeHidden()

  await clickMenu(app, 'check-for-updates')

  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  // The dialog is named by its text, so the text needs no role of its own.
  await expect(page.getByTestId('update-notice')).toHaveText(
    'Updates gibt es nur in der installierten App.',
  )
  // The question has the focus, so Enter answers it.
  await expect(page.getByTestId('update-ok')).toBeFocused()

  await page.getByTestId('update-ok').click()

  await expect(dialog).toBeHidden()
  // Nothing was asked of the feed, so no check counts as made.
  expect(existsSync(join(userData, 'update.json'))).toBe(false)
  expect(errors).toEqual([])
})

test('Escape closes the answer of a search too', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  await clickMenu(app, 'check-for-updates')
  await expect(page.getByTestId('update-dialog')).toBeVisible()
  await page.keyboard.press('Escape')

  await expect(page.getByTestId('update-dialog')).toBeHidden()
  expect(errors).toEqual([])
})

// The flow that finds a version is a unit test; here the main process hands the dialog the states
// it would send, and what the page does with them is checked.
test('the dialog of a new version shows what is new, points to the download page where it cannot install, and follows the progress', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  await stubOpenExternal(app)
  const show = (state: unknown): Promise<void> =>
    app.evaluate(({ BrowserWindow }, payload) => {
      BrowserWindow.getAllWindows()[0]?.webContents.send('update:changed', payload)
    }, state)
  const offer = {
    kind: 'offer',
    version: '1.9.0',
    current: '1.8.0',
    notes: 'English\n\n- First',
    blockReason: null,
    phase: 'ready',
    progress: null,
    error: null,
  }
  const dialog = page.getByTestId('update-dialog')
  const install = page.getByTestId('update-install')

  await show(offer)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading')).toHaveText('Endurance 1.9.0 ist verfügbar')
  await expect(dialog).toContainText('Du hast Version 1.8.0.')
  await expect(dialog.getByLabel('Versionshinweise')).toHaveText('English - First')
  await expect(install).toBeEnabled()
  await expect(install).toBeFocused()
  await expect(page.getByTestId('update-blocked')).toBeHidden()

  await show({ ...offer, notes: '', blockReason: 'Nicht möglich hier.' })
  await expect(dialog.getByLabel('Versionshinweise')).toHaveText('Zu dieser Version gibt es keine Hinweise.')
  await expect(install).toBeDisabled()
  await expect(install).toHaveAttribute('title', 'Nicht möglich hier.')
  await expect(page.getByTestId('update-blocked')).toContainText('Nicht möglich hier.')
  await page.getByTestId('update-open-page').click()
  await expect.poll(() => openedUrls(app)).toEqual(['https://github.com/PKuhlmay/endurance/releases'])

  await show({ ...offer, phase: 'downloading', progress: 0.4 })
  await expect(page.getByTestId('update-progress')).toContainText('Wird geladen … 40 %')
  // Said once at the start, not at every percent.
  await expect(page.getByTestId('live-polite')).toHaveText('Wird geladen …')
  await expect(page.getByRole('button', { name: 'Später' })).toBeDisabled()
  // Escape means "Später", which has to wait until the update is installed or has failed.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()

  await show({ ...offer, error: 'Update konnte nicht installiert werden: disk full' })
  await expect(page.getByTestId('update-error')).toHaveText('Update konnte nicht installiert werden: disk full')
  await expect(page.getByRole('button', { name: 'Später' })).toBeEnabled()

  await show(null)
  await expect(dialog).toBeHidden()
  expect(errors).toEqual([])
})
