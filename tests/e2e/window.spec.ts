import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './harness'

/** The Info.plist of the app bundle that an executable belongs to. */
const bundleInfo = (executable: string): Record<string, unknown> =>
  JSON.parse(
    execFileSync(
      'plutil',
      ['-convert', 'json', '-o', '-', join(dirname(executable), '..', 'Info.plist')],
      { encoding: 'utf8' },
    ),
  ) as Record<string, unknown>

/** How macOS lists a process: "Foreground" has a Dock icon and can be the active app. */
function macAppType(pid: number): string {
  const list = execFileSync('lsappinfo', ['list'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const entry = list.split(/^\s*\d+\) /m).find((each) => new RegExp(`\\bpid = ${pid}\\b`).test(each))
  return entry?.match(/\btype="(\w+)"/)?.[1] ?? 'not listed'
}

test('a test run shows nothing, and the page still behaves like one on screen', async ({
  endurance,
}) => {
  const { app, page } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  const main = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    return {
      pid: process.pid,
      executable: process.execPath,
      visible: window?.isVisible(),
      focused: window?.isFocused(),
    }
  })
  // Elsewhere than on a Mac the window is on a virtual screen, and shown (main/window/test-run.ts).
  if (process.platform === 'darwin') expect(main).toMatchObject({ visible: false, focused: false })
  // Soft, so that both are reported: how macOS lists the app now, and, because it reads this
  // before the first line of the app runs, that there is no Dock icon while it starts either.
  if (process.platform === 'darwin') {
    expect.soft(['BackgroundOnly', 'not listed']).toContain(macAppType(main.pid))
    expect.soft(bundleInfo(main.executable).LSUIElement).toBe(true)
  }

  // What layout, focus and keyboard tests rely on.
  expect(
    await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return {
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        size: [window.innerWidth, window.innerHeight],
      }
    }),
  ).toEqual({
    visibility: 'visible',
    focus: true,
    // The window is 1280 by 800. Elsewhere than on a Mac its menu bar takes a part of that.
    size: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getContentSize()),
  })
  expect(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize()),
  ).toEqual([1280, 800])
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.keyboard.type('typed')
  await expect(page.getByRole('searchbox')).toHaveValue('typed')
})

test('the page reaches the system only through the typed bridge', async ({ endurance }) => {
  const { page } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  const exposed = await page.evaluate(() => ({
    node: ['require', 'process', 'module', 'Buffer'].filter((name) => name in window),
    domains: Object.keys(window.endurance),
    app: Object.keys(window.endurance.app),
  }))

  expect(exposed).toEqual({
    node: [],
    domains: [
      'app',
      'claude',
      'editor',
      'files',
      'git',
      'jira',
      'language',
      'menu',
      'processes',
      'projects',
      'search',
      'start',
      'state',
      'terminal',
      'update',
      'usage',
    ],
    app: [
      'platform',
      'getInfo',
      'locale',
      'onLocaleChanged',
      'screenReader',
      'onScreenReaderChanged',
    ],
  })
})

test('the page cannot give itself access to a folder', async ({ endurance }) => {
  const { page, createFolder } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  const result = await page.evaluate(
    async (folders) => {
      const attempts: string[] = []
      for (const folder of folders) {
        attempts.push(
          await window.endurance.projects.openPath(folder).then(
            () => 'opened',
            (error: unknown) => (String(error).includes('open-failed:denied') ? 'refused' : String(error)),
          ),
        )
      }
      return {
        attempts,
        open: await window.endurance.projects.list(),
        channels: Object.keys(window.endurance.projects).sort(),
      }
    },
    ['/', createFolder('never-chosen')],
  )

  expect(result).toEqual({
    attempts: ['refused', 'refused'],
    open: [],
    // `askTrust` shows the native question; the page cannot answer it (IDE-130).
    channels: ['askTrust', 'close', 'list', 'onTrustChanged', 'openDialog', 'openPath'],
  })
})

test('the page runs in a sandboxed process', async ({ endurance }) => {
  test.skip(
    process.platform === 'linux',
    'Electron reports no sandbox state on Linux, and Playwright starts it with --no-sandbox there',
  )
  const { app, page } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  const sandboxed = await app.evaluate(({ app, BrowserWindow }) => {
    const pid = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId()
    return app.getAppMetrics().find((metric) => metric.pid === pid)?.sandboxed
  })

  expect(sandboxed).toBe(true)
})

test('the page cannot open windows', async ({ endurance }) => {
  const { app, page } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  // `window.open` returns null even when Electron does open a window, and a new window shows up
  // a moment later. So wait for it instead of checking the return value.
  const newWindow = app.waitForEvent('window', { timeout: 3000 }).then(
    () => 'opened',
    () => 'none',
  )
  await page.evaluate(() => {
    window.open('about:blank')
  })

  expect(await newWindow).toBe('none')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})

test('the page cannot navigate away', async ({ endurance }) => {
  const { app, page, tempDir } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  const target = join(tempDir, 'elsewhere.html')
  writeFileSync(target, '<title>Elsewhere</title>')
  expect(existsSync(target)).toBe(true)
  const before = page.url()

  // Runs after the app's own listener, so it sees whether that one stopped the navigation.
  const prevented = app.evaluate(
    ({ BrowserWindow }) =>
      new Promise<boolean>((resolve) => {
        // `will-frame-navigate` comes first; a navigation that it stops never reaches `will-navigate`.
        BrowserWindow.getAllWindows()[0]?.webContents.once('will-frame-navigate', (event) =>
          resolve(event.defaultPrevented),
        )
      }),
  )
  // A round trip through the main process: the listener above is in place afterwards.
  await app.evaluate(() => undefined)
  await page.evaluate(() => {
    window.location.href = 'https://example.com/elsewhere.html'
  })

  expect(await prevented).toBe(true)
  // Playwright's locators keep waiting for the cancelled navigation, so ask the page directly.
  expect(await page.evaluate(() => window.location.href)).toBe(before)

  // A file is not reachable from the page of the app at all: Chromium refuses before the app's
  // listener is asked (IDE-136).
  await page.evaluate((url) => {
    window.location.href = url
  }, pathToFileURL(target).href)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => window.location.href)).toBe(before)
})

test('the content security policy blocks inline scripts and remote requests', async ({
  endurance,
}) => {
  const { page } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  const result = await page.evaluate(async () => {
    const blocked: string[] = []
    document.addEventListener('securitypolicyviolation', (event) => {
      blocked.push(event.effectiveDirective)
    })
    const script = document.createElement('script')
    script.textContent = 'document.body.dataset.inline = "ran"'
    document.body.append(script)
    // `.invalid` never resolves, so nothing leaves the machine even without a policy.
    await fetch('https://endurance.invalid/').catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 100))
    return { inline: document.body.dataset.inline ?? 'blocked', blocked: blocked.sort() }
  })

  expect(result).toEqual({ inline: 'blocked', blocked: ['connect-src', 'script-src-elem'] })
})
