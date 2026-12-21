import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentElectron } from './agent-electron'
import { expect, launchApp, test } from './harness'

declare global {
  // In the main process of the app under test.
  var secondStarts: number
}

/*
 * IDE-142: two instances on one data folder would write state.json and jira.json against each
 * other. A second start on the same folder ends and tells the first; one with a folder of its own
 * runs beside it, which is what `pnpm dev:own` and every other E2E test rely on.
 */

test('a second start on the same data folder ends, and the first instance hears of it', async ({
  endurance,
}) => {
  const { app, page, userData, tempDir } = endurance
  await app.evaluate(({ app: electronApp }) => {
    globalThis.secondStarts = 0
    electronApp.on('second-instance', () => {
      globalThis.secondStarts++
    })
  })
  // The app's own files: Chromium makes its caches in the folder whenever it first needs them.
  const ownFiles = (): string[] => readdirSync(userData).filter((name) => name.includes('.json')).sort()
  // The first instance has written what it writes at its start.
  await page.waitForTimeout(2000)
  const before = ownFiles()

  // Playwright starts the first one without Chromium's sandbox on Linux, which a CI runner does
  // not allow; a start of our own has to say so itself.
  const flags = process.platform === 'linux' ? ['--no-sandbox'] : []
  const second = spawn(agentElectron(), [...flags, resolve(__dirname, '../..')], {
    env: {
      ...process.env,
      ENDURANCE_USER_DATA: userData,
      ENDURANCE_TEST_HIDDEN: '1',
      ZDOTDIR: join(tempDir, 'zsh'),
    },
    stdio: 'ignore',
  })
  try {
    const outcome = await Promise.race([
      new Promise<string>((done) => second.once('exit', (code, signal) => done(`exit ${code ?? signal}`))),
      new Promise<string>((done) => setTimeout(() => done('still running'), 20_000)),
    ])
    expect(outcome).toBe('exit 0')
  } finally {
    // Does nothing if it has ended.
    second.kill('SIGKILL')
  }

  await expect.poll(() => app.evaluate(() => globalThis.secondStarts)).toBe(1)
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  // The second start wrote nothing into the folder of the first.
  expect(ownFiles()).toEqual(before)
})

test('an instance with a data folder of its own runs beside the first', async ({ endurance }) => {
  const { app, tempDir } = endurance
  const other = join(tempDir, 'user-data-two')
  mkdirSync(other)

  const { app: second, page } = await launchApp(other, join(tempDir, 'zsh'))
  try {
    await expect(page.getByRole('button', { name: 'Ordner öffnen …' })).toBeVisible()
    expect(await second.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))).toBe(other)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  } finally {
    await second.close()
  }
})
