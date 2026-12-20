// What the editor does with the answers of the two servers in a `.vue` file (IDE-40, on the
// features of IDE-39): completion of members, components and props, going to a definition, the
// list of usages and renaming across `.vue` and `.ts` files. The real vtsls and Vue server run,
// on the sample project of `tests/vue-project.ts`.
import type { Locator, Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { appVue, counterDisplayVue, useCounterTs } from '../vue-project'
import { expect, test } from './harness'
import { errorsUnderlined, goTo, openFile, textInEditor, vueProject } from './vue-support'

test.describe.configure({ timeout: 180_000 })

// These use the keys and lists of IDE-39 (`src/renderer/src/editor/lsp/`), so they run as soon as
// that is merged. The same requests are checked against the real servers in language-vue.test.ts.
const codeFeaturesMerged = existsSync(
  join(__dirname, '../../src/renderer/src/editor/lsp/features.ts'),
)
test.skip(!codeFeaturesMerged, 'Waits for the code features of IDE-39')

const disk = (root: string, name: string): string => readFileSync(join(root, name), 'utf8')
const notice = (page: Page): Locator => page.getByTestId('code-notice')

/** Line and column, counted from 1, of `needle` in `text`, `offset` characters into it. */
function placeOf(text: string, needle: string, offset = 0): [number, number] {
  const index = text.indexOf(needle)
  if (index < 0) throw new Error(`"${needle}" is not in the text`)
  const before = text.slice(0, index + offset).split('\n')
  return [before.length, (before.at(-1)?.length ?? 0) + 1]
}

/** Where the cursor is, in which file, and what is in its line. */
async function expectCursor(
  page: Page,
  file: string,
  [line, column]: [number, number],
  lineText: string,
): Promise<void> {
  await expect(page.getByTestId('breadcrumb')).toHaveText(file)
  await expect(page.getByTestId('cursor-position')).toHaveText(`Zeile ${line}, Spalte ${column}`)
  await expect(page.locator('.cm-activeLine')).toHaveText(lineText)
}

/** A file with an error in it, so that its underline tells that the servers have the project. */
const withKnownError = (text: string): string =>
  text.replace('function describe', "const bad: number = 'x'\nvoid bad\n\nfunction describe")

/** Opens the file, and waits until the servers have told about the error that is in it. */
async function openWithServers(page: Page, root: string, name: string): Promise<void> {
  await openFile(page, root, name)
  await expect(errorsUnderlined(page, name.slice(name.lastIndexOf('/') + 1))).toHaveCount(1, {
    timeout: 60_000,
  })
}

/** CodeMirror ignores Enter for 75 ms after the list opened. */
const acceptable = (page: Page): Promise<void> => page.waitForTimeout(200)

test.describe('completion', () => {
  test('offers the members of a value in the script block and in a template expression', async ({
    endurance,
  }) => {
    const { page, errors } = endurance
    const draft = withKnownError(appVue)
      .replace('  return formatCount(counter.value.total)', "  counter.value\n  return ''")
      .replace('{{ formatCount(counter.total) }}', '{{ counter }}')
    const root = await vueProject(endurance, { 'src/App.vue': draft })
    await openWithServers(page, root, 'src/App.vue')

    await goTo(page, root, 'src/App.vue', ...placeOf(draft, 'counter.value\n', 'counter.value'.length))
    await page.keyboard.type('.')
    const labels = page.locator('.cm-tooltip-autocomplete .cm-completionLabel')
    await expect(labels).toHaveText(['label', 'total'], { timeout: 30_000 })
    await acceptable(page)
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => (await textInEditor(page, root, 'src/App.vue'))?.includes('\n  counter.value.label\n'))
      .toBe(true)

    const edited = (await textInEditor(page, root, 'src/App.vue')) ?? ''
    await goTo(page, root, 'src/App.vue', ...placeOf(edited, '{{ counter }}', '{{ counter'.length))
    await page.keyboard.type('.')
    await expect(labels).toHaveText(['label', 'total'], { timeout: 30_000 })
    await acceptable(page)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => (await textInEditor(page, root, 'src/App.vue'))?.includes('{{ counter.total }}'))
      .toBe(true)
    expect(errors).toEqual([])
  })

  test('offers a component by its name, and its props after a colon', async ({ endurance }) => {
    const { page, errors } = endurance
    const draft = withKnownError(appVue).replace('  <footer>', '  \n  <footer>')
    const root = await vueProject(endurance, { 'src/App.vue': draft })
    await openWithServers(page, root, 'src/App.vue')

    await goTo(page, root, 'src/App.vue', ...placeOf(draft, '  \n  <footer>', 2))
    await page.keyboard.type('<Coun')
    const labels = page.locator('.cm-tooltip-autocomplete .cm-completionLabel')
    await expect(labels.filter({ hasText: /^CounterDisplay$/ }).first()).toBeVisible({ timeout: 30_000 })
    await acceptable(page)
    await labels.filter({ hasText: /^CounterDisplay$/ }).first().click()
    await expect
      .poll(async () => (await textInEditor(page, root, 'src/App.vue'))?.includes('\n  <CounterDisplay\n'))
      .toBe(true)

    // Its props exist only because the Vue server could ask tsserver through the hub.
    await page.keyboard.type(' ')
    await page.keyboard.type(':')
    await expect(labels.filter({ hasText: /^:headline$/ })).toBeVisible({ timeout: 30_000 })
    await expect(labels.filter({ hasText: /^:amount$/ })).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe('going to a definition', () => {
  const jumps: {
    title: string
    from: [string, number]
    to: { file: string; breadcrumb: string; text: string; place: () => [number, number] }
  }[] = [
    {
      title: 'from a template expression into a closed .ts file',
      from: ['{{ formatCount', 5],
      to: {
        file: 'src/composables/useCounter.ts',
        breadcrumb: 'src › composables › useCounter.ts',
        text: 'export function formatCount(count: number): string {',
        place: () => placeOf(useCounterTs, 'export function formatCount', 'export function '.length),
      },
    },
    {
      title: 'from the script block into a closed .ts file',
      from: ['useCounter(0)', 3],
      to: {
        file: 'src/composables/useCounter.ts',
        breadcrumb: 'src › composables › useCounter.ts',
        text: 'export function useCounter(start: number) {',
        place: () => placeOf(useCounterTs, 'export function useCounter', 'export function '.length),
      },
    },
    {
      title: 'from a component tag to the component file',
      from: ['<CounterDisplay', 4],
      to: {
        file: 'src/components/CounterDisplay.vue',
        breadcrumb: 'src › components › CounterDisplay.vue',
        text: '<script setup lang="ts">',
        place: () => [1, 1],
      },
    },
    {
      title: 'from a prop attribute to its declaration in the other component',
      from: [':headline', 3],
      to: {
        file: 'src/components/CounterDisplay.vue',
        breadcrumb: 'src › components › CounterDisplay.vue',
        text: '  headline: string',
        place: () => placeOf(counterDisplayVue, '  headline: string', 2),
      },
    },
    {
      title: 'from a template event handler to the script block of the same file',
      from: ['increment(1)', 3],
      to: {
        file: 'src/App.vue',
        breadcrumb: 'src › App.vue',
        text: 'const { counter, increment } = useCounter(0)',
        place: () => placeOf(appVue, 'const { counter, increment }', 'const { counter, '.length),
      },
    },
  ]

  for (const jump of jumps) {
    test(`goes ${jump.title}`, async ({ endurance }) => {
      const { page, errors } = endurance
      const root = await vueProject(endurance, { 'src/App.vue': withKnownError(appVue) })
      await openWithServers(page, root, 'src/App.vue')
      const source = (await textInEditor(page, root, 'src/App.vue')) ?? ''
      await goTo(page, root, 'src/App.vue', ...placeOf(source, jump.from[0], jump.from[1]))

      // The servers may still be loading the project: the key is pressed until one answers.
      await expect(async () => {
        await page.keyboard.press('ControlOrMeta+b')
        await expectCursor(page, jump.to.breadcrumb, jump.to.place(), jump.to.text)
      }).toPass({ timeout: 60_000 })
      expect(errors).toEqual([])
    })
  }
})

test.describe('usages and info on hover', () => {
  test('lists a name in .vue and .ts files in the sidebar', async ({ endurance }) => {
    const { page } = endurance
    const root = await vueProject(endurance, { 'src/App.vue': withKnownError(appVue) })
    await openWithServers(page, root, 'src/App.vue')
    const source = (await textInEditor(page, root, 'src/App.vue')) ?? ''
    await goTo(page, root, 'src/App.vue', ...placeOf(source, '{{ formatCount', 5))

    await expect(async () => {
      await page.keyboard.press('Alt+F7')
      await expect(page.getByTestId('usages-summary')).toHaveText(
        '4 Verwendungen von „formatCount“ in 2 Dateien',
        { timeout: 3000 },
      )
    }).toPass({ timeout: 60_000 })
  })
})

test.describe('renaming', () => {
  /**
   * ⇧F6, the new name, Enter; then the notice says that it is done. Once: the servers may still
   * be loading the project, and the request waits for them. Asking again would rename twice.
   */
  async function rename(page: Page, to: string, files: number): Promise<void> {
    await page.keyboard.press('Shift+F6')
    const input = page.getByRole('textbox', { name: 'Neuer Name' })
    await expect(input).toBeFocused()
    await page.keyboard.type(to)
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    // Files that are not open are named in a question first (IDE-192).
    const proceed = page.getByRole('dialog').getByRole('button', { name: 'Umbenennen', exact: true })
    await expect(proceed.or(notice(page))).toBeVisible({ timeout: 60_000 })
    if (await proceed.isVisible()) await proceed.click()
    await expect(notice(page)).toContainText(`wurde in ${files} Dateien zu „${to}“ umbenannt`, {
      timeout: 60_000,
    })
  }

  const replaced = (text: string, changes: [string, string][]): string =>
    changes.reduce((result, [from, to]) => {
      if (!result.includes(from)) throw new Error(`Fixture text not found: ${from}`)
      return result.replace(from, to)
    }, text)

  const importFormat = [
    ['{ formatCount, useCounter }', '{ formatTotal, useCounter }'],
    ['return formatCount(', 'return formatTotal('],
    ['{{ formatCount(', '{{ formatTotal('],
  ] as [string, string][]

  test('from a template: changes the template and a closed .ts file', async ({ endurance }) => {
    const { page, errors } = endurance
    const root = await vueProject(endurance)
    await openFile(page, root, 'src/App.vue')
    await goTo(page, root, 'src/App.vue', ...placeOf(appVue, 'counter.label', 'counter.'.length + 1))

    await rename(page, 'caption', 2)

    expect(await textInEditor(page, root, 'src/App.vue')).toBe(
      replaced(appVue, [['counter.label', 'counter.caption']]),
    )
    expect(disk(root, 'src/composables/useCounter.ts')).toBe(
      replaced(useCounterTs, [
        ['  label: string', '  caption: string'],
        ["label: 'Klicks'", "caption: 'Klicks'"],
      ]),
    )
    expect(disk(root, 'src/App.vue')).toBe(appVue)
    expect(errors).toEqual([])
  })

  test('from a .ts file: changes import, script and template of a closed .vue file', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await vueProject(endurance)
    await openFile(page, root, 'src/composables/useCounter.ts')
    await goTo(page, root, 'src/composables/useCounter.ts', ...placeOf(useCounterTs, 'function formatCount', 'function '.length + 2))

    await rename(page, 'formatTotal', 2)

    expect(await textInEditor(page, root, 'src/composables/useCounter.ts')).toBe(
      replaced(useCounterTs, [['function formatCount', 'function formatTotal']]),
    )
    expect(disk(root, 'src/App.vue')).toBe(replaced(appVue, importFormat))
  })

  test('from a use of an import in the template: renames the declaration, with no alias', async ({
    endurance,
  }) => {
    const { page } = endurance
    const root = await vueProject(endurance)
    await openFile(page, root, 'src/App.vue')
    await goTo(page, root, 'src/App.vue', ...placeOf(appVue, '{{ formatCount', 5))

    await rename(page, 'formatTotal', 2)

    expect(await textInEditor(page, root, 'src/App.vue')).toBe(replaced(appVue, importFormat))
    expect(disk(root, 'src/composables/useCounter.ts')).toBe(
      replaced(useCounterTs, [['function formatCount', 'function formatTotal']]),
    )
  })

  test('of a prop attribute: changes the closed child component', async ({ endurance }) => {
    const { page } = endurance
    const root = await vueProject(endurance)
    await openFile(page, root, 'src/App.vue')
    await goTo(page, root, 'src/App.vue', ...placeOf(appVue, ':headline', 3))

    await rename(page, 'heading', 2)

    expect(await textInEditor(page, root, 'src/App.vue')).toBe(
      replaced(appVue, [[':headline=', ':heading=']]),
    )
    expect(disk(root, 'src/components/CounterDisplay.vue')).toBe(
      replaced(counterDisplayVue, [
        ['  headline: string', '  heading: string'],
        ['{{ headline }}', '{{ heading }}'],
      ]),
    )
  })
})
