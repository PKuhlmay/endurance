// The Vue server beside the TypeScript server (IDE-40): errors of script and template in a
// `.vue` file, and the two processes as a pair. The real vtsls and Vue server run, on the
// sample project of `tests/vue-project.ts`. What the editor does with completion, definition and
// rename in `.vue` files is in language-vue-features.spec.ts.
import type { Locator, Page } from '@playwright/test'
import { appVue } from '../vue-project'
import { expect, test } from './harness'
import {
  code,
  errorsUnderlined,
  openFile,
  servers,
  vueProject,
  writeOnDisk,
} from './vue-support'

// Two servers start in these, and tsserver loads the Vue plugin: a cold start takes a while.
test.describe.configure({ timeout: 180_000 })

const withScriptError =(text: string): string =>
  text.replace('function describe', "const wrong: number = 'text'\nvoid wrong\n\nfunction describe")
const withTemplateError = (text: string): string =>
  text.replace('</footer>', '{{ counter.missingField }}</footer>')

/**
 * Puts the pointer on a mark until its tooltip shows the text. The marks are drawn again as the
 * lists of the two servers arrive, and a pointer that was on the old one starts nothing.
 */
async function hoverUntilTold(page: Page, mark: Locator, text: string): Promise<void> {
  await expect(async () => {
    await page.mouse.move(0, 0)
    await mark.hover({ force: true })
    await expect(page.locator('.cm-tooltip-lint')).toContainText(text, { timeout: 3000 })
  }).toPass({ timeout: 30_000 })
}

test('shows type errors of the script and of the template, and a compiler error beside them', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const broken = withTemplateError(withScriptError(appVue))
  const root = await vueProject(endurance, { 'src/App.vue': broken })

  await openFile(page, root, 'src/App.vue')

  await expect(errorsUnderlined(page, 'App.vue')).toHaveText(['wrong', 'missingField'], {
    timeout: 60_000,
  })
  await hoverUntilTold(page, errorsUnderlined(page, 'App.vue').first(), "Type 'string' is not assignable to type 'number'.")
  await hoverUntilTold(
    page,
    errorsUnderlined(page, 'App.vue').last(),
    "Property 'missingField' does not exist on type '{ total: number; label: string; }'.",
  )

  // The compiler error is the Vue server's. The type error of vtsls must not go away for it.
  writeOnDisk(
    root,
    'src/App.vue',
    withScriptError(appVue).replace('</footer>', '</footer>\n  <div>'),
  )
  const marks = code(page, 'App.vue').locator('.cm-lintRange')
  // The template error of before goes, the compiler error comes, and the script error stays.
  await expect(marks.filter({ hasText: 'missingField' })).toHaveCount(0, { timeout: 30_000 })
  await expect(marks).toHaveText(['wrong'])
  // The compiler reports the missing end tag at one place, which is a point and not a range.
  const point = code(page, 'App.vue').locator('.cm-lintPoint-error')
  await expect(point).toHaveCount(1, { timeout: 30_000 })
  await hoverUntilTold(page, point, 'Element is missing end tag.')

  writeOnDisk(root, 'src/App.vue', appVue)
  await expect(code(page, 'App.vue').locator('.cm-lintRange, .cm-lintPoint')).toHaveCount(0, {
    timeout: 30_000,
  })
  expect(errors).toEqual([])
})

test('runs the Vue server only for .vue files, starts both again when one ends, and ends both with the project', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = await vueProject(endurance, { 'src/App.vue': withScriptError(appVue) })

  await openFile(page, root, 'src/composables/useCounter.ts')
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 60_000 }).toBe(1)
  await expect.poll(() => servers(endurance, 'tsserver.js').length, { timeout: 60_000 }).toBeGreaterThan(0)
  // Long enough for a Vue server that was started too early to be there: it waits for tsserver.
  await page.waitForTimeout(4000)
  expect(servers(endurance, 'vue-language-server.js')).toHaveLength(0)

  await openFile(page, root, 'src/App.vue')
  await expect(errorsUnderlined(page, 'App.vue')).toHaveText(['wrong'], { timeout: 60_000 })
  expect(servers(endurance, 'vue-language-server.js')).toHaveLength(1)
  const [vtsls] = servers(endurance, 'vtsls.js')
  const [vue] = servers(endurance, 'vue-language-server.js')

  // The Vue server ends: vtsls goes with it, both start again, and the file shows its errors again.
  process.kill(vue?.pid ?? 0, 'SIGKILL')
  await expect
    .poll(() => servers(endurance, 'vtsls.js').map(({ pid }) => pid), { timeout: 30_000 })
    .not.toContain(vtsls?.pid)
  await expect
    .poll(() => servers(endurance, 'vue-language-server.js').map(({ pid }) => pid), { timeout: 60_000 })
    .not.toContain(vue?.pid)
  await expect.poll(() => servers(endurance, 'vue-language-server.js').length).toBe(1)
  await expect(errorsUnderlined(page, 'App.vue')).toHaveText(['wrong'], { timeout: 60_000 })

  // vtsls ends: the Vue server goes with it.
  const [second] = servers(endurance, 'vue-language-server.js')
  const [vtslsAgain] = servers(endurance, 'vtsls.js')
  process.kill(vtslsAgain?.pid ?? 0, 'SIGKILL')
  await expect
    .poll(() => servers(endurance, 'vue-language-server.js').map(({ pid }) => pid), { timeout: 30_000 })
    .not.toContain(second?.pid)
  await expect.poll(() => servers(endurance, 'vue-language-server.js').length, { timeout: 60_000 }).toBe(1)
  await expect(errorsUnderlined(page, 'App.vue')).toHaveText(['wrong'], { timeout: 60_000 })

  await page.getByTitle('demo schließen').click()
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 15_000 }).toBe(0)
  await expect.poll(() => servers(endurance, 'vue-language-server.js').length, { timeout: 15_000 }).toBe(0)
  await expect.poll(() => servers(endurance, 'tsserver.js').length, { timeout: 15_000 }).toBe(0)
})
