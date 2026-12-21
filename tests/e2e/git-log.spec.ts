import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'
import type { Endurance } from './harness'

const sample = {
  'app/composables/useForecast.ts': 'export const hours = 1\n',
  'README.md': 'weather\n',
}

const area = (page: Page): Locator => page.getByTestId('area-git-log')
const header = (page: Page): Locator => area(page).getByTestId('git-log-header')
const list = (page: Page): Locator => area(page).getByRole('listbox', { name: 'Commits' })
const rows = (page: Page): Locator => list(page).getByRole('option')
const note = (page: Page): Locator => area(page).getByTestId('git-log-note')
const detail = (page: Page): Locator => area(page).getByTestId('git-log-detail')
const files = (page: Page): Locator => detail(page).getByRole('list', { name: /Dateien/ })
const row = (page: Page, subject: string): Locator =>
  rows(page).filter({ has: page.locator('[data-subject]', { hasText: subject }) })

/** Each row as "subject id pushed". */
const shown = (page: Page): Promise<string[]> =>
  rows(page).evaluateAll((items) =>
    items.map((item) => {
      const text = (part: string): string =>
        item.querySelector(`[${part}]`)?.textContent?.trim() ?? ''
      return `${text('data-subject')} ${text('data-id-text')} ${item.getAttribute('data-pushed')}`
    }),
  )

/**
 * The first row that is fully inside the scrolled area. Measured against the area, not the page:
 * rows drawn above it as overscan are still on the page, and how many there are depends on how
 * far the list has caught up with the scrolling.
 */
const topRowId = (viewport: Locator): Promise<string | null> =>
  viewport.evaluate((element) => {
    const edge = element.getBoundingClientRect().top
    const first = [...element.querySelectorAll('li')].find(
      (item) => item.getBoundingClientRect().top >= edge,
    )
    return first?.getAttribute('data-id') ?? null
  })

const shortId = (root: string, revision = 'HEAD'): string => git(root, 'rev-parse', '--short=7', revision)

/** A bare repository as `origin`, with the branch pushed and tracked. */
function addRemote(endurance: Endurance, root: string): string {
  const bare = endurance.createFolder('origin.git')
  git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
  git(root, 'remote', 'add', 'origin', bare)
  git(root, 'push', '--quiet', '--set-upstream', 'origin', 'main')
  return bare
}

function commit(root: string, message: string, file = 'README.md'): void {
  write(root, file, `${message}\n`)
  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', `--message=${message}`)
}

const projectTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

test('says in each row how long ago the commit is', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  const commitAgo = (message: string, hours: number): void => {
    write(root, 'README.md', `${message}\n`)
    git(root, 'add', '--all')
    const date = new Date(Date.now() - hours * 3600_000).toISOString()
    git(root, 'commit', '--quiet', `--message=${message}`, `--date=${date}`)
  }
  commitAgo('[TASK] WS-21 - Three hours old', 3)
  commitAgo('[TASK] WS-22 - Yesterday', 25)
  commitAgo('[TASK] WS-23 - Last month', 24 * 40)
  commit(root, '[TASK] WS-24 - Just now')

  await openFolders(endurance, root)

  const times = (): Promise<string[]> =>
    rows(page).evaluateAll((items) =>
      items.map((item) => item.querySelector('[data-time-text]')?.textContent?.trim() ?? ''),
    )
  const fortyDaysAgo = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(
    new Date(Date.now() - 40 * 24 * 3600_000),
  )
  await expect.poll(async () => (await times()).slice(0, 4)).toEqual([
    'gerade eben',
    fortyDaysAgo,
    'gestern',
    'vor 3 Stunden',
  ])
  expect(errors).toEqual([])
})

test('lists the commits with dots for the unpushed ones, "N voraus" and the legend', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  commit(root, '[TASK] WS-11 - Update dependencies')
  addRemote(endurance, root)
  commit(root, '[BUGFIX] WS-13 - Fix wind unit conversion')
  commit(root, '[FEATURE] WS-12 - Add hourly forecast chart')

  await openFolders(endurance, root)

  await expect(header(page)).toHaveText('main · 2 voraus')
  await expect(area(page).getByText('Git-Verlauf', { exact: true })).toBeVisible()
  await expect(note(page)).toHaveText('Gefüllte Punkte sind noch nicht gepusht.')
  await expect.poll(() => shown(page)).toEqual([
    `[FEATURE] WS-12 - Add hourly forecast chart ${shortId(root, 'HEAD')} noch nicht gepusht`,
    `[BUGFIX] WS-13 - Fix wind unit conversion ${shortId(root, 'HEAD~1')} noch nicht gepusht`,
    `[TASK] WS-11 - Update dependencies ${shortId(root, 'HEAD~2')} gepusht`,
    `init ${shortId(root, 'HEAD~3')} gepusht`,
  ])

  // The dots say it in words, too, and by their shape.
  await expect(rows(page).first()).toHaveAccessibleName(
    `[FEATURE] WS-12 - Add hourly forecast chart, ${shortId(root)}, noch nicht gepusht, Aktueller Zweig main`,
  )
  await expect(rows(page).nth(2)).toHaveAccessibleName(
    `[TASK] WS-11 - Update dependencies, ${shortId(root, 'HEAD~2')}, gepusht, Zweig origin/main auf dem Server`,
  )
  const dot = (index: number): Promise<{ fill: string; border: string }> =>
    rows(page)
      .nth(index)
      .locator('.dot')
      .evaluate((element) => {
        const style = getComputedStyle(element)
        return { fill: style.backgroundColor, border: style.borderTopWidth }
      })
  expect(await dot(0)).toEqual({ fill: 'rgb(43, 85, 224)', border: '0px' })
  expect((await dot(2)).fill).toBe('rgba(0, 0, 0, 0)')
  expect((await dot(2)).border).toBe('2px')

  // The same number as the status says.
  const ahead = await page.evaluate(async () => {
    const [project] = await window.endurance.projects.list()
    const status = await window.endurance.git.status(project?.id ?? '', null)
    return status.kind === 'repository' ? status.upstream?.ahead : null
  })
  expect(ahead).toBe(2)
  expect(errors).toEqual([])
})

test('follows commits, pushes, pulls and branch switches', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  const bare = addRemote(endurance, root)
  await openFolders(endurance, root)
  await expect(header(page)).toHaveText('main · nichts voraus')
  await expect(rows(page)).toHaveCount(1)

  commit(root, 'local one')
  await expect(header(page)).toHaveText('main · 1 voraus')
  await expect(rows(page)).toHaveCount(2)
  await expect(row(page, 'local one')).toHaveAttribute('data-pushed', 'noch nicht gepusht')

  git(root, 'push', '--quiet')
  await expect(header(page)).toHaveText('main · nichts voraus')
  await expect(row(page, 'local one')).toHaveAttribute('data-pushed', 'gepusht')

  // A commit of somebody else, pulled.
  const clone = join(endurance.tempDir, 'projects', 'clone')
  git(endurance.tempDir, 'clone', '--quiet', bare, clone)
  commit(clone, 'from the server')
  git(clone, 'push', '--quiet', 'origin', 'main')
  git(root, 'pull', '--quiet', '--ff-only')
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).first()).toContainText('from the server')
  await expect(header(page)).toHaveText('main · nichts voraus')

  // A branch of its own has no upstream, and a detached HEAD no branch.
  git(root, 'switch', '--quiet', '--create', 'feature/IDE-37')
  await expect(header(page)).toHaveText('feature/IDE-37 · ohne Gegenstück')
  await expect(note(page)).toContainText('kein Gegenstück auf dem Server')
  await expect(note(page)).toContainText('lässt sich nicht sagen')
  await expect(rows(page).first()).toHaveAttribute('data-pushed', 'unknown')
  git(root, 'switch', '--quiet', '--detach', 'HEAD~1')
  await expect(header(page)).toHaveText(`Kein Zweig · ${shortId(root)}`)
  await expect(note(page)).toContainText('Kein Zweig ausgecheckt')
  await expect(rows(page)).toHaveCount(2)

  git(root, 'switch', '--quiet', 'main')
  await expect(header(page)).toHaveText('main · nichts voraus')
  expect(errors).toEqual([])
})

/** The labels of the refs in the row of a commit, as text, and by kind. */
const refLabels = (page: Page, subject: string): Locator =>
  row(page, subject).locator('[data-ref]')
const kindsOf = (labels: Locator): Promise<(string | null)[]> =>
  labels.evaluateAll((items) => items.map((item) => item.getAttribute('data-kind')))

test('shows the refs at the commits, and a new tag, a fetch and a push without a reload', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  commit(root, '[TASK] WS-11 - Update dependencies')
  git(root, 'tag', 'v0.9.0')
  const bare = addRemote(endurance, root)
  // origin/HEAD is only a pointer to origin/main and has no label of its own.
  git(root, 'remote', 'set-head', 'origin', 'main')
  commit(root, '[FEATURE] WS-12 - Add hourly forecast chart')

  await openFolders(endurance, root)

  const newest = refLabels(page, 'WS-12')
  const older = refLabels(page, 'WS-11')
  await expect(newest).toHaveText(['HEAD → main'])
  await expect(older).toHaveText(['v0.9.0', 'origin/main'])
  expect(await kindsOf(newest)).toEqual(['branch'])
  expect(await kindsOf(older)).toEqual(['tag', 'remote'])
  await expect(rows(page).first()).toHaveAccessibleName(/, Aktueller Zweig main$/)
  await expect(rows(page).nth(1)).toHaveAccessibleName(/, Tag v0\.9\.0, Zweig origin\/main auf dem Server$/)

  // Colour is not the only signal: each kind has its own icon, and its own colours.
  const look = async (label: Locator) =>
    label.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        icon: element.querySelector('svg')?.innerHTML ?? '',
        background: style.backgroundColor,
        color: style.color,
        border: style.borderTopStyle,
      }
    })
  const [head, tag, remote] = [await look(newest.first()), await look(older.nth(0)), await look(older.nth(1))]
  expect(new Set([head.icon, tag.icon, remote.icon]).size).toBe(3)
  expect(new Set([head.background, tag.background, remote.background]).size).toBe(3)
  expect(new Set([head.color, tag.color, remote.color]).size).toBe(3)

  // A new tag, annotated, and one on an older commit.
  git(root, 'tag', '--annotate', '--message=Release', 'v1.0.0')
  git(root, 'tag', 'v0.8.0', 'HEAD~2')
  await expect(newest).toHaveText(['HEAD → main', 'v1.0.0'])
  await expect(refLabels(page, 'init')).toHaveText(['v0.8.0'])

  // A fetch that only brings a tag at a commit we have: neither HEAD nor the upstream moves.
  const clone = join(endurance.tempDir, 'projects', 'clone')
  git(endurance.tempDir, 'clone', '--quiet', bare, clone)
  git(clone, 'tag', 'from-server', 'HEAD')
  git(clone, 'push', '--quiet', 'origin', 'from-server')
  git(root, 'fetch', '--quiet', '--tags', 'origin')
  await expect(older).toHaveText(['from-server', 'v0.9.0', 'origin/main'])

  // A push moves origin/main to the newest commit.
  git(root, 'push', '--quiet')
  await expect(newest).toHaveText(['HEAD → main', 'v1.0.0', 'origin/main'])
  await expect(older).toHaveText(['from-server', 'v0.9.0'])

  // The commit's detail shows the same refs.
  await row(page, 'WS-12').click()
  await expect(detail(page).getByTestId('git-log-detail-refs').locator('[data-ref]')).toHaveText([
    'HEAD → main',
    'v1.0.0',
    'origin/main',
  ])
  git(root, 'tag', 'v1.0.1')
  await expect(detail(page).getByTestId('git-log-detail-refs').locator('[data-ref]')).toHaveText([
    'HEAD → main',
    'v1.0.0',
    'v1.0.1',
    'origin/main',
  ])

  // A detached HEAD has a label of its own, and the branch is just a branch then.
  git(root, 'switch', '--quiet', '--detach', 'HEAD~1')
  await expect(refLabels(page, 'WS-11')).toHaveText(['HEAD', 'from-server', 'v0.9.0'])
  expect(await kindsOf(refLabels(page, 'WS-11'))).toEqual(['detached', 'tag', 'tag'])
  expect(errors).toEqual([])
})

test('keeps a row on one line with many refs: "+N" for the rest, and the tooltip lists all', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  for (let n = 1; n <= 6; n++) git(root, 'tag', `release-${n}`)
  await openFolders(endurance, root)

  const first = rows(page).first()
  await expect(refLabels(page, 'init')).toHaveText(['HEAD → main', 'release-1', 'release-2'])
  await expect(first.locator('[data-ref-more]')).toHaveText('+4')
  await expect(first.getByTestId('git-log-refs')).toHaveAttribute(
    'title',
    [
      'Aktueller Zweig main',
      ...[1, 2, 3, 4, 5, 6].map((n) => `Tag release-${n}`),
    ].join('\n'),
  )
  const box = await first.boundingBox()
  expect(box?.height).toBe(24)
  const labels = await first.getByTestId('git-log-refs').boundingBox()
  expect(labels?.height).toBeLessThanOrEqual(24)
  expect(labels?.y).toBeGreaterThanOrEqual(box?.y ?? 0)

  // The detail has them all, without "+N".
  await first.click()
  const shown = detail(page).getByTestId('git-log-detail-refs')
  await expect(shown.locator('[data-ref]')).toHaveCount(7)
  await expect(shown.locator('[data-ref-more]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('says it when the upstream is gone, there is no commit and no repository', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  // Gone on the server too: the quiet fetch when the project comes to the front (IDE-35)
  // would otherwise bring origin/main back.
  const bare = addRemote(endurance, root)
  git(bare, 'update-ref', '-d', 'refs/heads/main')
  git(root, 'update-ref', '-d', 'refs/remotes/origin/main')
  const fresh = endurance.createFolder('fresh')
  git(fresh, 'init', '--quiet', '--initial-branch=main')
  const plain = endurance.createFolder('plain')

  await openFolders(endurance, root, fresh, plain)

  await expect(header(page)).toHaveText('main · origin/main fehlt')
  await expect(note(page)).toHaveText(
    'origin/main gibt es nicht mehr. Ob Commits gepusht sind, lässt sich nicht sagen.',
  )
  await expect(rows(page)).toHaveCount(1)
  await projectTab(page, 'fresh').click()
  await expect(area(page)).toContainText('Auf „main“ gibt es noch keine Commits.')
  await expect(rows(page)).toHaveCount(0)
  await projectTab(page, 'plain').click()
  await expect(area(page)).toContainText('Kein Git-Repository.')
  await expect(header(page)).toHaveCount(0)

  // The first commit of an empty repository shows up.
  await projectTab(page, 'fresh').click()
  commit(fresh, 'first')
  await expect(rows(page)).toHaveCount(1)
  await expect(header(page)).toHaveText('main · ohne Gegenstück')
  expect(errors).toEqual([])
})

test('shows the files of a commit, and a click on one opens the comparison', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, 'app/composables/useForecast.ts', 'export const hours = 2\n')
  write(root, 'app/new.ts', 'new\n')
  git(root, 'rm', '--quiet', 'README.md')
  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', '--message=Change things\n\nA longer explanation\nover two lines.')
  const id = git(root, 'rev-parse', 'HEAD')
  await openFolders(endurance, root)
  await expect(rows(page)).toHaveCount(2)

  // Who and when are in the description of the row, not only in its tooltip (IDE-176).
  await expect(row(page, 'Change things')).toHaveAttribute('aria-description', /^.+, \d/)
  await row(page, 'Change things').click()

  await expect(row(page, 'Change things')).toHaveAttribute('aria-selected', 'true')
  await expect(detail(page).getByTestId('git-log-detail-id')).toHaveText(id.slice(0, 7))
  await expect(detail(page).getByTestId('git-log-message')).toHaveText(
    'Change things\n\nA longer explanation\nover two lines.',
  )
  const names = (): Promise<string[]> =>
    files(page)
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const text = (part: string): string =>
            button.querySelector(`[${part}]`)?.textContent?.trim() ?? ''
          return `${text('data-letter')} ${text('data-name')} ${text('data-folder')}`.trim()
        }),
      )
  await expect
    .poll(names)
    .toEqual(['D README.md', 'M useForecast.ts app/composables', 'N new.ts app'])
  await expect(files(page).getByRole('button').first()).toHaveAccessibleName(/, /)

  await detail(page).getByRole('button', { name: /useForecast.ts/ }).click()

  const tab = page
    .getByRole('tablist', { name: 'Offene Dateien' })
    .getByRole('tab', { name: new RegExp(`useForecast\\.ts.*${id.slice(0, 7)}`) })
  await expect(tab).toBeVisible()
  await expect(page.getByTestId('git-diff')).toBeVisible()
  await expect(page.getByTestId('git-diff-after')).toHaveText(`Commit ${id.slice(0, 7)}`)

  // The first commit has every file as new, and its message.
  await row(page, 'init').click()
  await expect(detail(page).getByRole('paragraph').filter({ hasText: 'Erster Commit.' })).toBeVisible()
  await expect(files(page).getByRole('button')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('works with the keyboard', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  for (const message of ['two', 'three', 'four']) commit(root, message)
  write(root, 'extra.txt', 'x\n')
  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', '--message=five')
  await openFolders(endurance, root)
  await expect(rows(page)).toHaveCount(5)

  // One stop in the tab order.
  await expect(list(page).locator('[role=option][tabindex="0"]')).toHaveCount(1)
  await rows(page).first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'four')).toBeFocused()
  await page.keyboard.press('End')
  await expect(row(page, 'init')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(row(page, 'five')).toBeFocused()
  await expect(detail(page)).toHaveCount(0)

  await page.keyboard.press('Enter')
  await expect(row(page, 'five')).toHaveAttribute('aria-selected', 'true')
  await expect(files(page).getByRole('button')).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(row(page, 'four')).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'five')).toHaveAttribute('aria-selected', 'false')

  // Escape in the list closes the files, Enter shows them again.
  await expect(files(page).getByRole('button')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(detail(page)).toHaveCount(0)
  await expect(row(page, 'four')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(files(page).getByRole('button')).toHaveCount(1)

  // Into the files and back with Escape, which closes them.
  await page.keyboard.press('Tab')
  await expect(detail(page).getByTestId('git-log-copy-id')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(detail(page).getByTestId('git-log-message')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(files(page).getByRole('button').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(detail(page)).toHaveCount(0)
  await expect(row(page, 'four')).toBeFocused()
  expect(errors).toEqual([])
})

test('keeps its place, the choice and the scroll position when the history moves', async ({
  endurance,
}) => {
  test.slow()
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  fastImport(root, 450)
  await openFolders(endurance, root)
  await expect(rows(page).first()).toContainText('commit 450')
  expect(await rows(page).count(), 'only what is in sight is drawn').toBeLessThan(40)

  // 100 are read; the end brings the next 100.
  await rows(page).first().focus()
  await page.keyboard.press('End')
  await expect(row(page, 'commit 351')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'commit 350')).toBeFocused()
  await expect(row(page, 'commit 350')).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(row(page, 'commit 350')).toHaveAttribute('aria-selected', 'true')

  // Scroll a bit and let a commit arrive: what is in sight stays, and so does the choice.
  const viewport = area(page).getByTestId('git-log-viewport')
  await viewport.evaluate((element) => (element.scrollTop = 2230))
  const before = await viewport.evaluate((element) => element.scrollTop)
  const top = await topRowId(viewport)
  commit(root, 'a new one')
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(before + 24)
  const after = await topRowId(viewport)
  expect(after).toBe(top)
  await expect(detail(page)).toBeVisible()
  await expect(detail(page).getByTestId('git-log-detail-id')).toHaveText(
    git(root, 'rev-parse', '--short=7', 'HEAD~101'),
  )

  // Another project and back: the list is where it was.
  const other = endurance.createFolder('other')
  await openFolders(endurance, other)
  await expect(area(page)).toContainText('Kein Git-Repository.')
  await projectTab(page, 'weather').click()
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollTop))
    .toBe(before + 24)
  expect(errors).toEqual([])
})

test('stays in its place with very long and multi-line messages', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  const long = `[FEATURE] WS-1 - ${'a very long subject '.repeat(40)}`
  commit(root, long.trim())
  write(root, 'b.txt', 'b\n')
  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', '--message=Short subject\n\nand a body\nwith lines')
  await openFolders(endurance, root)
  await expect(rows(page)).toHaveCount(3)

  const overflow = await area(page).evaluate((element) => element.scrollWidth - element.clientWidth)
  expect(overflow).toBe(0)
  await expect(row(page, 'Short subject')).toHaveAttribute('title', /Short subject\nTest, .*\n[0-9a-f]{40}/)
  await expect(row(page, 'Short subject').locator('[data-subject]')).toHaveText('Short subject')
  const subject = row(page, 'a very long subject').locator('[data-subject]')
  const [fits, scrolls] = await subject.evaluate((element) => [
    element.clientWidth,
    element.scrollWidth,
  ])
  expect(scrolls).toBeGreaterThan(fits)
  expect(errors).toEqual([])
})

/** A history of `count` commits, made at once. */
function fastImport(root: string, count: number): void {
  const lines: string[] = []
  for (let n = 1; n <= count; n++) {
    lines.push('commit refs/heads/main', `mark :${n}`)
    lines.push(`committer Test <test@example.invalid> ${1_600_000_000 + n} +0000`)
    const message = `commit ${n}`
    lines.push(`data ${message.length}`, message)
    if (n > 1) lines.push(`from :${n - 1}`)
    lines.push('')
  }
  execFileSync('git', ['-C', root, 'fast-import', '--quiet', '--force'], {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
    input: lines.join('\n'),
    maxBuffer: 1 << 28,
  })
  git(root, 'reset', '--quiet', '--hard')
}
