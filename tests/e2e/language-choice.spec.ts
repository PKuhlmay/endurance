import type { ElectronApplication, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { locales } from '../../src/shared/i18n'
import { answerQuestions, clickMenu, expect, launchApp, proceed, test } from './harness'

/*
 * The language is chosen in the menu "Darstellung" > "Sprache" and takes effect at once: in the
 * UI, in the menu (which is built anew) and in the file that keeps it for the next start. It needs
 * a second language to switch to, so it waits until English exists.
 */
test.skip(locales.length < 2, 'needs a second language')

const other = locales.find((locale) => locale !== 'de') ?? 'de'

const labelOf = (app: ElectronApplication, id: string): Promise<string> =>
  app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.label ?? '', id)

const checkedItem = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.checked), [
    'language-system',
    ...locales.map((locale) => `language-${locale}`),
  ])

const uiLanguage = (page: Page): Promise<{ api: string; lang: string; text: string }> =>
  page.evaluate(async () => ({
    api: await window.endurance.app.locale(),
    lang: document.documentElement.lang,
    text: document.body.innerText,
  }))

test('a test run is German, and the menu says so', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  expect((await uiLanguage(page)).api).toBe('de')
  expect(await checkedItem(app)).toEqual(['language-de'])
  expect(errors).toEqual([])
})

/**
 * The elements that show their text in less room than it needs (cut off or hidden), named by their
 * place in the page, not by their text, so that two languages can be compared.
 */
const cutOff = (page: Page): Promise<{ place: string; text: string }[]> =>
  page.evaluate(() => {
    const placeOf = (element: Element): string => {
      const own = `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join('')}`
      return element.parentElement && element.parentElement !== document.body
        ? `${placeOf(element.parentElement)} > ${own}`
        : own
    }
    const found: { place: string; text: string }[] = []
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      const own = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
      if (!own) continue
      const style = getComputedStyle(element)
      const clips = style.overflowX === 'hidden' || style.textOverflow === 'ellipsis'
      if (clips && element.scrollWidth > element.clientWidth + 1) {
        found.push({ place: placeOf(element), text: element.textContent?.trim().slice(0, 60) ?? '' })
      }
    }
    return found
  })

test('no English text is cut off where the German one is not', async ({ endurance }) => {
  const { app, page, openProjects, errors } = endurance
  await openProjects('weather')
  await expect(page.getByTestId('terminal-pane').first()).toBeVisible()
  const german = new Set((await cutOff(page)).map(({ place }) => place))

  await clickMenu(app, `language-${other}`)
  await expect.poll(async () => (await uiLanguage(page)).api).toBe(other)
  await expect(page.getByTestId('terminal-pane').first()).toBeVisible()
  const only = (await cutOff(page)).filter(({ place }) => !german.has(place))
  expect(only).toEqual([])
  expect(errors).toEqual([])
})

test('the menu sets the language at once, and the app remembers it', async ({ endurance }) => {
  const { app, page, userData, tempDir, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()
  const before = await uiLanguage(page)
  const labelBefore = await labelOf(app, 'appearance-light')

  await clickMenu(app, `language-${other}`)
  await expect.poll(async () => (await uiLanguage(page)).api).toBe(other)
  const after = await uiLanguage(page)
  expect(after.lang).toBe(other)
  expect(after.text).not.toBe(before.text)
  expect(await labelOf(app, 'appearance-light')).not.toBe(labelBefore)
  expect(await checkedItem(app)).toEqual([`language-${other}`])
  expect(JSON.parse(readFileSync(join(userData, 'language.json'), 'utf8'))).toEqual({ language: other })

  // The app is started anew: it keeps the language, in the UI and in the menu.
  await answerQuestions(app, proceed)
  await app.close()
  const next = await launchApp(userData, join(tempDir, 'zsh'))
  try {
    await expect(next.page.getByTestId('start-screen')).toBeVisible()
    expect((await uiLanguage(next.page)).api).toBe(other)
    expect(await labelOf(next.app, 'appearance-light')).not.toBe(labelBefore)
    expect(await checkedItem(next.app)).toEqual([`language-${other}`])
  } finally {
    await answerQuestions(next.app, proceed)
    await next.app.close()
  }
  expect(errors).toEqual([])
})
