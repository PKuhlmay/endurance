// The TypeScript server in a project: it starts with the first file it takes, shows its errors
// in the editor, starts again when it ends, and goes with the project tab. The real vtsls runs.
import type { Locator, Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { documentEnd, documentStart } from './platform'
import { processTable } from './process-table'

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
}

async function openFile(page: Page, root: string, name: string): Promise<void> {
  await page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').openFile(project.id, path)
    },
    [root, join(root, name)] as const,
  )
}

/** A project that has a TypeScript configuration, and these files. */
async function projectWith(
  endurance: Endurance,
  files: Record<string, string>,
  name = 'demo',
): Promise<string> {
  const [root = ''] = await endurance.openProjects(name)
  const all = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022' } }),
    ...files,
  }
  for (const [file, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const code = (page: Page, name: string): Locator => page.getByRole('textbox', { name, exact: true })
const errorsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-error')
const serverNotice = (page: Page): Locator => page.getByTestId('language-server')

interface Process {
  pid: number
  command: string
}

/** What the app has started and not ended: its children, and theirs. */
function descendants(rootPid: number): Process[] {
  const table = processTable()
  const found: Process[] = []
  const queue = [rootPid]
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const child of table.filter(({ ppid }) => ppid === parent)) {
      found.push({ pid: child.pid, command: child.command })
      queue.push(child.pid)
    }
  }
  return found
}

const pidOf = (endurance: Endurance): number => endurance.app.process().pid ?? 0
const servers = (
  endurance: Endurance,
  program: 'vtsls.js' | 'some-sass-language-server',
): Process[] =>
  // tsserver is a thread of vtsls now, no process of its own. A server is found by the variable
  // that the main process puts into its environment (`process-table.ts`).
  descendants(pidOf(endurance)).filter(({ command }) => command.includes(`ENDURANCE_LANGUAGE_SERVER=${program}`))

test('shows a type error as an underline, and takes it away once it is fixed', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  // Name with a space, brackets, `@`, `+` and an umlaut: the server spells such a path its own
  // way, and brackets are what the page leaves alone but the server escapes.
  const root = await projectWith(
    endurance,
    { 'src/a.ts': "export const x: number = 'a'\n" },
    'dëmo (1) @b+c',
  )

  await openFile(page, root, 'src/a.ts')

  await expect(errorsUnderlined(page, 'a.ts')).toHaveCount(1, { timeout: 30_000 })
  await expect(errorsUnderlined(page, 'a.ts')).toHaveText('x')
  await errorsUnderlined(page, 'a.ts').hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText(
    "Type 'string' is not assignable to type 'number'.",
  )

  // Typed text goes to the server as a change, which brings the new answer: an error in another
  // place (the old underline went with the text that it was under).
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('export const x: number = 1\nexport const y: string = 5\n')
  await expect(errorsUnderlined(page, 'a.ts')).toHaveCount(1, { timeout: 30_000 })
  await expect(errorsUnderlined(page, 'a.ts')).toHaveText('y')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('export const x: number = 1\n')
  await expect(errorsUnderlined(page, 'a.ts')).toHaveCount(0, { timeout: 30_000 })
  expect(errors).toEqual([])
})

test('starts with the first file it takes and ends with the project tab', async ({
  endurance,
}) => {
  const { page } = endurance
  const root = await projectWith(endurance, {
    'notes.md': '# Notes\n',
    'src/a.ts': 'export const a = 1\n',
  })

  await openFile(page, root, 'notes.md')
  await expect(code(page, 'notes.md')).toBeVisible()
  expect(servers(endurance, 'vtsls.js')).toHaveLength(0)

  await openFile(page, root, 'src/a.ts')
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 30_000 }).toBe(1)

  // The memory view calls it by its name, not a service of Electron (IDE-140).
  await page.getByTestId('usage').click()
  await expect(
    page.getByTestId('usage-popover').getByTestId('usage-process').filter({ hasText: 'Sprachserver (typescript)' }),
  ).toHaveCount(1)
  await page.keyboard.press('Escape')

  await page.getByTitle('demo schließen').click()
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 15_000 }).toBe(0)
})

test('starts again after it ended, and says so when it keeps ending', async ({ endurance }) => {
  const { page } = endurance
  const root = await projectWith(endurance, {
    'src/a.ts': "export const x: number = 'a'\n",
    'src/b.ts': 'export const b = 1\n',
  })
  await openFile(page, root, 'src/a.ts')
  await expect(errorsUnderlined(page, 'a.ts')).toHaveCount(1, { timeout: 30_000 })
  await expect(serverNotice(page)).toHaveCount(0)

  // One crash: a new process, and a client that starts over with it. Only that client brings
  // the answer for what is typed now.
  const [first] = servers(endurance, 'vtsls.js')
  process.kill(first?.pid ?? 0, 'SIGKILL')
  await expect
    .poll(() => servers(endurance, 'vtsls.js').map(({ pid }) => pid), { timeout: 15_000 })
    .not.toContain(first?.pid)
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 15_000 }).toBe(1)
  await code(page, 'a.ts').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('export const y: string = 5\n')
  await expect(errorsUnderlined(page, 'a.ts')).toHaveCount(1, { timeout: 30_000 })
  await expect(errorsUnderlined(page, 'a.ts')).toHaveText('y')

  // Three more within a minute: it is not started again.
  for (let crash = 0; crash < 3; crash++) {
    await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 15_000 }).toBe(1)
    const [running] = servers(endurance, 'vtsls.js')
    process.kill(running?.pid ?? 0, 'SIGKILL')
  }
  await expect(serverNotice(page)).toContainText('TypeScript-Server nicht verfügbar', { timeout: 15_000 })
  // Said to a screen reader, and the whole text is one click from being copied (IDE-172).
  await expect(page.getByTestId('live-assertive')).toContainText('TypeScript-Server nicht verfügbar')
  await expect(serverNotice(page).getByRole('button', { name: 'Ganzen Text zeigen' })).toBeVisible()
  await expect.poll(() => servers(endurance, 'vtsls.js').length).toBe(0)

  // Another file of the project is a new try.
  await openFile(page, root, 'src/b.ts')
  await expect.poll(() => servers(endurance, 'vtsls.js').length, { timeout: 30_000 }).toBe(1)
  await expect(serverNotice(page)).toHaveCount(0)
})

/** A Nuxt-like project with stylesheets; the `~/` alias points into its `app/` folder. */
async function styleProject(endurance: Endurance, files: Record<string, string>): Promise<string> {
  const [root = ''] = await endurance.openProjects('demo')
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const warningsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-warning')
const cursorPosition = (page: Page): Locator => page.getByTestId('cursor-position')

test('the SCSS server shows an unknown property, starts with the first stylesheet and ends with the project', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await styleProject(endurance, {
    'notes.md': '# Notes\n',
    'app/assets/main.scss': '.a {\n  colr: red;\n}\n',
  })
  const sass = () => servers(endurance, 'some-sass-language-server')

  await openFile(page, root, 'notes.md')
  await expect(code(page, 'notes.md')).toBeVisible()
  expect(sass()).toHaveLength(0)

  await openFile(page, root, 'app/assets/main.scss')

  await expect.poll(() => sass().length, { timeout: 30_000 }).toBe(1)
  await expect(warningsUnderlined(page, 'main.scss')).toHaveText('colr', { timeout: 30_000 })
  await warningsUnderlined(page, 'main.scss').hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText("Unknown property: 'colr'")
  // It is the SCSS server alone: a stylesheet does not start vtsls.
  expect(servers(endurance, 'vtsls.js')).toHaveLength(0)

  await page.getByTitle('demo schließen').click()
  await expect.poll(() => sass().length, { timeout: 15_000 }).toBe(0)
  expect(errors).toEqual([])
})

test('the SCSS server completes through a namespace and jumps to a variable of another file by the ~/ alias', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = await styleProject(endurance, {
    'app/assets/_vars.scss': '$primary: red;\n$only-here: 1px;\n',
    'app/assets/_index.scss': '@forward "vars";\n',
    'app/main.scss': '@use "~/assets/index" as v;\n\n.a {\n  color: v.$only-here;\n}\n',
  })
  await openFile(page, root, 'app/main.scss')
  await expect(code(page, 'main.scss')).toBeVisible()
  await expect
    .poll(() => servers(endurance, 'some-sass-language-server').length, { timeout: 30_000 })
    .toBe(1)

  // Typing `v.` brings the variables of the file behind the namespace, which came by `@forward`
  // and a `~/` path. The server answers once it has read the project: the first try may be empty.
  await code(page, 'main.scss').focus()
  await page.keyboard.press(documentEnd)
  await page.keyboard.type('.b {\n  margin: v.')
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('$only-here', { timeout: 30_000 })
  await page.keyboard.press('Escape')

  // From inside `$only-here` on line 4: ⌘B opens `_vars.scss` at the declaration.
  await page.keyboard.press(documentStart)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  for (let step = 0; step < 15; step++) await page.keyboard.press('ArrowRight')
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+b')
    await expect(code(page, '_vars.scss')).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 30_000 })
  await expect(cursorPosition(page)).toHaveText('Zeile 2, Spalte 1')
  expect(errors).toEqual([])
})
