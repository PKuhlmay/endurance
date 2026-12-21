import type { Locator, Page } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'

/*
 * The Jira window talks to a mock of Jira Cloud on this machine: a test run asks the server named
 * in ENDURANCE_JIRA_BASE_URL instead of https://<site> (main/jira/index.ts), and keeps the token
 * out of the keychain.
 */

const email = 'me@example.com'
const goodToken = 'tok-good-1234'
/** 80 characters or more, for what must be cut short: an account, a status, a filter. */
const longEmail = `${'lange-adresse-'.repeat(5)}@example.com`
const longStatus = 'Wartet auf die Freigabe durch die Fachabteilung und danach auf den Betriebsrat vor Ort'
/** A filter name can be 60 characters long; that is too wide for the window at its narrowest. */
const longFilter = 'Alle Tickets der Fachabteilung, die der Betriebsrat nicht fr'
const port = 41000 + (process.pid % 2000)

const levels: Record<string, number> = { Epic: 1, Story: 0, Bug: 0, Unteraufgabe: -1 }

const issue = (
  key: string,
  summary: string,
  type: string,
  status: string,
  options: { text?: string; parent?: string; done?: boolean } = {},
) => ({
  key,
  fields: {
    summary,
    issuetype: { name: type, hierarchyLevel: levels[type] ?? 0 },
    status: { name: status, statusCategory: { key: options.done ? 'done' : 'indeterminate' } },
    ...(options.parent ? { parent: { key: options.parent } } : {}),
    description: options.text
      ? {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: options.text }] }],
        }
      : null,
  },
})

/*
 * IDE-10 is an epic with two open children (a story with a subtask, and a bug) and two done
 * ones; IDE-3 belongs to no epic. IDE-11 is done itself and the epic of one open story.
 */
const projects: Record<string, { open: unknown[]; done: unknown[] }> = {
  IDE: {
    open: [
      issue('IDE-10', 'Jira-Fenster', 'Epic', 'In Arbeit'),
      issue('IDE-1', 'Erstes Ticket', 'Story', 'In Arbeit', {
        text: 'Beschreibung des ersten Tickets',
        parent: 'IDE-10',
      }),
      issue('IDE-2', 'Zweites Ticket', 'Bug', 'Zur Entwicklung ausgewählt', { parent: 'IDE-10' }),
      issue('IDE-3', 'Drittes Ticket', 'Story', 'Zur Entwicklung ausgewählt'),
      issue('IDE-4', 'Unteraufgabe', 'Unteraufgabe', 'Zur Entwicklung ausgewählt', {
        parent: 'IDE-1',
      }),
      issue('IDE-12', 'Kind eines fertigen Epics', 'Story', 'Zur Entwicklung ausgewählt', {
        parent: 'IDE-11',
      }),
    ],
    done: [
      issue('IDE-11', 'Fertiges Epic', 'Epic', 'Erledigt', { done: true }),
      issue('IDE-8', 'Fertig eins', 'Story', 'Erledigt', { parent: 'IDE-10', done: true }),
      issue('IDE-9', 'Fertig zwei', 'Story', 'Erledigt', { parent: 'IDE-10', done: true }),
    ],
  },
  EMPTY: { open: [], done: [] },
  LONG: { open: [issue('LONG-1', 'Ein Ticket', 'Story', longStatus)], done: [] },
}

let server: Server
/** What the mock was asked, newest last. */
const requests: { path: string; jql: string | null; authorization: string | undefined }[] = []

const basic = (user: string, token: string): string =>
  `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`

function answer(request: IncomingMessage): { status: number; body: unknown } {
  const url = new URL(request.url ?? '/', 'http://mock')
  const jql = url.searchParams.get('jql')
  requests.push({ path: url.pathname, jql, authorization: request.headers.authorization })
  const known = [basic(email, goodToken), basic(longEmail, goodToken)]
  if (expired || !known.includes(request.headers.authorization ?? '')) {
    return { status: 401, body: {} }
  }
  if (url.pathname === '/rest/api/3/myself') return { status: 200, body: { accountId: 'a' } }
  // Every status of the project, also those no ticket has: "Backlog", "Test" and "Abgelehnt".
  if (url.pathname === '/rest/api/3/project/IDE/statuses') {
    const workflow = ['Backlog', 'Zur Entwicklung ausgewählt', 'In Arbeit', 'Test', 'Erledigt']
    return {
      status: 200,
      body: [
        { name: 'Story', statuses: workflow.map((name) => ({ name })) },
        { name: 'Bug', statuses: [...workflow, 'Abgelehnt'].map((name) => ({ name })) },
      ],
    }
  }
  if (url.pathname === '/rest/api/3/search/jql') {
    const query = jql ?? ''
    const wanted = (keys: string): string[] => keys.split(',').map((each) => each.trim())
    const everything = Object.values(projects).flatMap(({ open, done }) => [...open, ...done])
    const keyOf = (each: unknown): string => (each as { key: string }).key
    const parentOf = (each: unknown): string | undefined =>
      (each as { fields: { parent?: { key: string } } }).fields.parent?.key
    // The parents of open tickets, then the done children of epics: both asked for by key.
    const keys = /^key in \(([^)]*)\)/.exec(query)?.[1]
    if (keys !== undefined) {
      const asked = wanted(keys)
      return { status: 200, body: { issues: everything.filter((each) => asked.includes(keyOf(each))) } }
    }
    const parents = /^parent in \(([^)]*)\) AND statusCategory = Done/.exec(query)?.[1]
    if (parents !== undefined) {
      const asked = wanted(parents)
      const done = Object.values(projects).flatMap((each) => each.done)
      return { status: 200, body: { issues: done.filter((each) => asked.includes(parentOf(each) ?? '')) } }
    }
    const key = /project = "([A-Z0-9_]+)"/.exec(query)?.[1] ?? ''
    const found = projects[key]
    return found ? { status: 200, body: { issues: found.open } } : { status: 400, body: {} }
  }
  return { status: 404, body: {} }
}

/** How long the mock waits before it answers, so a test can see the window while it loads. */
let delayMs = 0
/** Whether the mock turns every token down, as Atlassian does once one has expired. */
let expired = false
test.afterEach(() => {
  expired = false
})

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const { status, body } = answer(request)
    setTimeout(() => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }, delayMs)
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
})
test.afterAll(() => new Promise<void>((done) => server.close(() => done())))
test.beforeEach(() => {
  requests.length = 0
})

test.use({ launchVariables: { ENDURANCE_JIRA_BASE_URL: `http://127.0.0.1:${port}` } })

const railButton = (page: Page): Locator =>
  page.getByTestId('area-tool-rail').getByRole('button', { name: 'Jira', exact: true })
const jiraWindow = (page: Page): Locator => page.getByTestId('jira-window')
const rows = (page: Page): Locator => jiraWindow(page).getByTestId('jira-row')

async function boxes(page: Page): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {}
  for (const name of ['editor', 'terminal', 'claude', 'files']) {
    result[name] = await page.getByTestId(`area-${name}`).boundingBox()
  }
  return result
}

async function signIn(page: Page, token: string, address = email): Promise<void> {
  const window = jiraWindow(page)
  await window.getByLabel('Jira-Adresse').fill('mock.atlassian.net')
  await window.getByLabel('E-Mail').fill(address)
  await window.getByLabel('API-Token').fill(token)
  await window.getByRole('button', { name: 'Anmelden' }).click()
}

test('opens the Jira window over the workbench, signs in and lists the tickets', async ({
  endurance,
}) => {
  const { page, errors, userData } = endurance
  await endurance.openProjects('ide')

  // The icon sits under "Probleme" and opens a window that floats over the areas.
  const rail = page.getByTestId('area-tool-rail').getByRole('button')
  const names = await rail.evaluateAll((buttons) =>
    buttons.map((button) => button.getAttribute('aria-label')),
  )
  expect(names.indexOf('Jira')).toBe(names.indexOf('Probleme') + 1)
  const before = await boxes(page)
  await railButton(page).click()
  await expect(jiraWindow(page)).toBeVisible()
  await expect(jiraWindow(page).getByRole('heading', { name: 'Jira', exact: true })).toBeVisible()
  expect(await boxes(page)).toEqual(before)
  expect(
    await page.evaluate(() =>
      document.querySelector('[data-testid="jira-window"]')?.contains(document.activeElement),
    ),
  ).toBe(true)

  // Escape closes it and the focus goes back to the icon.
  await page.keyboard.press('Escape')
  await expect(jiraWindow(page)).toHaveCount(0)
  await expect(railButton(page)).toBeFocused()
  await railButton(page).click()
  await expect(jiraWindow(page)).toBeVisible()

  // Not signed in: a form, and a wrong token is turned down with a hint.
  await signIn(page, 'wrong')
  await expect(jiraWindow(page).getByTestId('jira-sign-in-error')).toContainText('Anmeldung abgelehnt')
  await signIn(page, goodToken)
  await expect(jiraWindow(page).getByText(`${email} · mock.atlassian.net`)).toBeVisible()
  // The token never rests on the disk as it was typed.
  const kept = join(userData, 'jira.json')
  expect(existsSync(kept)).toBe(true)
  expect(readFileSync(kept, 'utf8')).not.toContain(goodToken)

  // Without a key for the project there is nothing to list, and it says why.
  await expect(jiraWindow(page).getByTestId('jira-list-problem')).toContainText('noch kein Jira-Projekt')
  await jiraWindow(page).getByLabel('Jira-Projekt dieses Projekts').fill('ide')
  await jiraWindow(page).getByRole('button', { name: 'Übernehmen' }).click()

  // The tickets are a tree: epics on top with their progress, below them their children, below
  // those the subtasks; what belongs to no epic is in a group at the end.
  await expect(rows(page)).toHaveText([
    /Epic: EIDE-10Jira-Fenster2\/4In Arbeit/,
    /Story: SIDE-1Erstes TicketIn Arbeit/,
    /Unteraufgabe: UIDE-4UnteraufgabeZur Entwicklung ausgewählt/,
    /Bug: BIDE-2Zweites TicketZur Entwicklung ausgewählt/,
    /Epic: EIDE-11Fertiges Epic0\/1/,
    /Story: SIDE-12Kind eines fertigen Epics/,
    /^Ohne Epic$/,
    /Story: SIDE-3Drittes Ticket/,
  ])
  await expect(rows(page).first()).toHaveAttribute('aria-level', '1')
  await expect(rows(page).nth(1)).toHaveAttribute('aria-level', '2')
  await expect(rows(page).nth(2)).toHaveAttribute('aria-level', '3')
  await expect(jiraWindow(page).getByRole('tree', { name: 'Tickets' })).toBeVisible()
  await expect(jiraWindow(page).getByTestId('jira-legend')).toContainText('7 Tickets')
  expect(requests.map(({ jql }) => jql)).toContain(
    'project = "IDE" AND statusCategory != Done ORDER BY status ASC, key ASC',
  )
  const searches = requests.filter(({ path }) => path === '/rest/api/3/search/jql')
  expect(searches.length).toBeGreaterThan(0)
  expect(searches.every(({ authorization }) => authorization === basic(email, goodToken))).toBe(true)

  // A ticket opens to its description and can be opened in the browser.
  const first = rows(page).filter({ hasText: 'Erstes Ticket' })
  await first.click()
  await expect(jiraWindow(page)).toContainText('Beschreibung des ersten Tickets')
  await expect(jiraWindow(page).getByRole('button', { name: 'Im Browser öffnen' })).toBeVisible()

  // The assignment stays with the project; signing out asks for the sign-in again.
  await page.keyboard.press('Escape')
  await railButton(page).click()
  await expect(jiraWindow(page).getByLabel('Jira-Projekt dieses Projekts')).toHaveValue('IDE')
  await jiraWindow(page).getByRole('button', { name: 'Abmelden' }).click()
  await jiraWindow(page).getByRole('button', { name: 'Token löschen und abmelden' }).click()
  await expect(jiraWindow(page).getByLabel('API-Token')).toBeVisible()
  expect(errors).toEqual([])
})

test('explains an unknown project, an empty one and a missing network', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('ide')
  await railButton(page).click()
  await signIn(page, goodToken)
  const window = jiraWindow(page)
  const key = window.getByLabel('Jira-Projekt dieses Projekts')
  const apply = window.getByRole('button', { name: 'Übernehmen' })

  await key.fill('nope')
  await apply.click()
  await expect(window.getByTestId('jira-list-problem')).toContainText('„NOPE“ gibt es nicht')

  await key.fill('empty')
  await apply.click()
  await expect(window).toContainText('Keine offenen Tickets in EMPTY.')

  await key.fill('ide-5')
  await apply.click()
  await expect(window.getByTestId('jira-key-error')).toContainText('kein gültiger Jira-Projekt-Key')
  // The field points at its error (IDE-172).
  await expect(key).toHaveAttribute('aria-invalid', 'true')
  await expect(key).toHaveAccessibleDescription(/kein gültiger Jira-Projekt-Key/)

  // The server goes away: offline, with a way to try again.
  await key.fill('ide')
  await apply.click()
  await expect(window.getByTestId('jira-row')).toHaveCount(8)
  await new Promise<void>((done) => server.close(() => done()))
  try {
    await window.getByRole('button', { name: 'Übernehmen' }).click()
    await expect(window.getByTestId('jira-list-problem')).toContainText('Keine Verbindung zu Jira')
    await expect(window.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  } finally {
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  }
  await window.getByRole('button', { name: 'Erneut versuchen' }).click()
  await expect(window.getByTestId('jira-row')).toHaveCount(8)
  expect(errors.filter((message) => !message.includes('Failed to load resource'))).toEqual([])
})

/** Signs in, sets the key IDE and waits for the tree of the mock. */
async function openTree(endurance: Endurance): Promise<void> {
  const { page } = endurance
  await endurance.openProjects('ide')
  await railButton(page).click()
  await signIn(page, goodToken)
  await jiraWindow(page).getByLabel('Jira-Projekt dieses Projekts').fill('ide')
  await jiraWindow(page).getByRole('button', { name: 'Übernehmen' }).click()
  await expect(rows(page)).toHaveCount(8)
}

const filterButtons = (page: Page): Locator => jiraWindow(page).getByTestId('jira-filter')

test('names a ticket row and keeps its description outside the row, and says when it opens (IDE-173)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openTree(endurance)

  const story = jiraWindow(page).getByRole('treeitem', { name: /IDE-1.*Erstes Ticket.*In Arbeit/ })
  await expect(story).toHaveCount(1)
  await story.focus()
  await page.keyboard.press('Enter')
  const detail = jiraWindow(page).getByRole('group', { name: 'Beschreibung zu IDE-1' })
  await expect(detail).toContainText('Beschreibung des ersten Tickets')
  await expect(detail.getByRole('button', { name: 'Im Browser öffnen' })).toBeVisible()
  await expect(story.getByRole('button', { name: 'Im Browser öffnen' })).toHaveCount(0)
  await expect(page.getByTestId('live-polite')).toHaveText('Beschreibung zu IDE-1 geöffnet')

  await page.keyboard.press('Enter')
  await expect(detail).toHaveCount(0)
  await expect(page.getByTestId('live-polite')).toHaveText('Beschreibung zu IDE-1 geschlossen')
  expect(errors).toEqual([])
})

test('folds and unfolds epics and tickets, with the mouse and the arrow keys, and keeps it', async ({
  endurance,
}) => {
  const { page, errors, userData } = endurance
  await openTree(endurance)
  const epic = rows(page).first()
  await expect(epic).toHaveAttribute('aria-expanded', 'true')

  // The arrow folds the epic: its three tickets are gone from the tree.
  await epic.getByRole('button', { name: 'Zuklappen' }).click()
  await expect(epic).toHaveAttribute('aria-expanded', 'false')
  await expect(rows(page)).toHaveCount(5)
  await epic.getByRole('button', { name: 'Aufklappen' }).click()
  await expect(rows(page)).toHaveCount(8)

  // The story with a subtask folds on its own, with the keyboard.
  const story = rows(page).filter({ hasText: 'Erstes Ticket' })
  await story.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(story).toHaveAttribute('aria-expanded', 'false')
  await expect(rows(page)).toHaveCount(7)
  await page.keyboard.press('ArrowRight')
  await expect(story).toHaveAttribute('aria-expanded', 'true')
  // Right again goes to the first child, left goes back to what it hangs from.
  await page.keyboard.press('ArrowRight')
  await expect(rows(page).nth(2)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(story).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(epic).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(story).toBeFocused()

  // A ticket without children has no state to fold.
  await expect(rows(page).nth(2)).not.toHaveAttribute('aria-expanded', /.*/)

  // The folded state stays with the Jira project: closed and opened again, it is the same.
  await epic.getByRole('button', { name: 'Zuklappen' }).click()
  await expect(rows(page)).toHaveCount(5)
  await page.keyboard.press('Escape')
  await railButton(page).click()
  await expect(rows(page)).toHaveCount(5)
  expect(readFileSync(join(userData, 'jira.json'), 'utf8')).toContain('IDE-10')
  expect(errors).toEqual([])
})

test('saves filters, switches between them by click and keeps them across a restart', async ({
  endurance,
}) => {
  const { page, errors, tempDir, userData } = endurance
  await openTree(endurance)
  const dialog = jiraWindow(page).getByTestId('jira-filter-dialog')
  const legend = jiraWindow(page).getByTestId('jira-legend')

  // Two filters come with it, "Alles offen" in use.
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Ohne Epics'])
  await expect(filterButtons(page).first()).toHaveAttribute('aria-current', 'true')
  await expect(filterButtons(page).first()).not.toHaveAttribute('aria-pressed', /.*/)

  // Without epics, their children stand under a plain row with the name of the epic: no badge,
  // no progress.
  await filterButtons(page).nth(1).click()
  await expect(filterButtons(page).nth(1)).toHaveAttribute('aria-current', 'true')
  await expect(filterButtons(page).first()).not.toHaveAttribute('aria-current', 'true')
  await expect(rows(page)).toHaveText([
    'Jira-Fenster',
    /IDE-1Erstes Ticket/,
    /IDE-4Unteraufgabe/,
    /IDE-2Zweites Ticket/,
    'Fertiges Epic',
    /IDE-12Kind eines fertigen Epics/,
    'Ohne Epic',
    /IDE-3Drittes Ticket/,
  ])
  await expect(legend).toContainText('5 Tickets')

  // A new filter: only bugs. It is used right away.
  await jiraWindow(page).getByRole('button', { name: '+ Filter anlegen' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(dialog.getByTestId('jira-filter-problem')).toContainText('Namen')
  // The field has the focus again and points at the error (IDE-172).
  await expect(dialog.getByLabel('Name')).toBeFocused()
  await expect(dialog.getByLabel('Name')).toHaveAccessibleDescription(/Namen/)
  await dialog.getByLabel('Name').fill('Nur Bugs')
  await dialog.getByLabel('Bug').check()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Ohne Epics', 'Nur Bugs'])
  await expect(rows(page)).toHaveText(['Jira-Fenster', /IDE-2Zweites Ticket/])
  await expect(legend).toContainText('1 Ticket ')

  // The search narrows down further, and Escape empties it without closing the window.
  const search = jiraWindow(page).getByRole('searchbox', { name: 'Tickets suchen' })
  await filterButtons(page).first().click()
  await search.fill('DRITTES')
  await expect(rows(page)).toHaveText(['Ohne Epic', /IDE-3Drittes Ticket/])
  // The number of hits is said once typing has paused (IDE-172).
  await expect(page.getByTestId('live-polite')).toHaveText('1 Treffer')
  await search.fill('IDE-4')
  // The story stays as the row the subtask hangs from; the epic becomes a plain row.
  await expect(rows(page)).toHaveText(['Jira-Fenster', /IDE-1Erstes Ticket/, /IDE-4Unteraufgabe/])
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(jiraWindow(page)).toBeVisible()
  await expect(rows(page)).toHaveCount(8)

  // Nothing matches: it says so, with the way back.
  await search.fill('gibt es nicht')
  await expect(jiraWindow(page)).toContainText('Kein Ticket passt zu diesem Filter.')
  await jiraWindow(page).getByRole('button', { name: 'Zurück zu „Alles offen“' }).click()
  await expect(rows(page)).toHaveCount(8)
  await expect(search).toHaveValue('')

  // Rename, from the context menu.
  await filterButtons(page).nth(2).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Umbenennen …' }).click()
  await dialog.getByLabel('Name').fill('Fehler')
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Ohne Epics', 'Fehler'])
  await expect(rows(page)).toHaveText(['Jira-Fenster', /IDE-2Zweites Ticket/])

  // Edit: the criteria come back as they were saved.
  await filterButtons(page).nth(2).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bearbeiten …' }).click()
  await expect(dialog.getByLabel('Bug')).toBeChecked()
  await expect(dialog.getByLabel('Story')).not.toBeChecked()
  await dialog.getByLabel('Bug').uncheck()
  await dialog.getByLabel('Zur Entwicklung ausgewählt').check()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  // The status "Zur Entwicklung ausgewählt" holds four tickets, and the story with an open subtask
  // stays as the row that subtask hangs from: five tickets, the epics only as plain rows.
  await expect(legend).toContainText('5 Tickets')

  // "Alles offen" cannot be deleted.
  await filterButtons(page).first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Löschen' })).toBeDisabled()
  await page.keyboard.press('Escape')

  // A restart keeps the filters and the one in use.
  await filterButtons(page).nth(2).click()
  expect(readFileSync(join(userData, 'jira.json'), 'utf8')).toContain('Fehler')
  await endurance.app.close()
  const { app, page: again } = await launchApp(userData, join(tempDir, 'zsh'), {
    ENDURANCE_JIRA_BASE_URL: `http://127.0.0.1:${port}`,
  })
  try {
    await railButton(again).click()
    await expect(filterButtons(again)).toHaveText(['Alles offen', 'Ohne Epics', 'Fehler'])
    await expect(filterButtons(again).nth(2)).toHaveAttribute('aria-current', 'true')
    await expect(jiraWindow(again).getByTestId('jira-legend')).toContainText('5 Tickets')

    // Deleting the one in use goes back to "Alles offen".
    await filterButtons(again).nth(2).click({ button: 'right' })
    await again.getByRole('menuitem', { name: 'Löschen' }).click()
    await expect(filterButtons(again)).toHaveText(['Alles offen', 'Ohne Epics'])
    await expect(filterButtons(again).first()).toHaveAttribute('aria-current', 'true')
    await expect(rows(again)).toHaveCount(8)
  } finally {
    await app.close()
  }
  expect(errors).toEqual([])
})

test('excludes by status with "ist keins von", and keeps it', async ({ endurance }) => {
  const { page, errors, userData } = endurance
  await openTree(endurance)
  const dialog = jiraWindow(page).getByTestId('jira-filter-dialog')
  const statuses = dialog.getByTestId('jira-filter-statuses')

  await jiraWindow(page).getByRole('button', { name: '+ Filter anlegen' }).click()
  await dialog.getByLabel('Name').fill('Nicht in Entwicklung')
  // Each criterion has its own switch, "ist eins von" first.
  await expect(statuses.getByRole('radiogroup')).toBeVisible()
  await expect(statuses.getByRole('radio', { name: 'ist eins von' })).toBeChecked()
  // All statuses of the project are there, in Jira's order, also those no open ticket has.
  await expect(statuses.locator('input[type="checkbox"]')).toHaveCount(6)
  await expect(statuses.locator('label.check').filter({ has: page.locator('input[type="checkbox"]') })).toHaveText([
    'Backlog',
    'Zur Entwicklung ausgewählt',
    'In Arbeit',
    'Test',
    'Erledigt',
    'Abgelehnt',
  ])
  await statuses.getByRole('radio', { name: 'ist keins von' }).check()
  await statuses.getByLabel('Zur Entwicklung ausgewählt').check()
  await dialog.getByRole('button', { name: 'Speichern' }).click()

  // The four tickets in that status are gone; the others stay.
  await expect(rows(page)).toHaveText([
    /IDE-10Jira-Fenster/,
    /IDE-1Erstes Ticket/,
    /IDE-11Fertiges Epic/,
  ])
  await expect(jiraWindow(page).getByTestId('jira-legend')).toContainText('3 Tickets')
  expect(readFileSync(join(userData, 'jira.json'), 'utf8')).toContain('"excludeStatuses"')

  // Editing shows the switch as it was saved; an empty selection restricts nothing again.
  await jiraWindow(page).getByTestId('jira-filter-edit').click()
  await expect(statuses.getByRole('radio', { name: 'ist keins von' })).toBeChecked()
  await statuses.getByLabel('Zur Entwicklung ausgewählt').uncheck()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(rows(page)).toHaveCount(8)
  expect(errors).toEqual([])
})

test('edits the filter in use with the pencil next to it', async ({ endurance }) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const dialog = jiraWindow(page).getByTestId('jira-filter-dialog')
  const pencil = jiraWindow(page).getByTestId('jira-filter-edit')

  // Only the chip in use has one, and it names the filter.
  await expect(pencil).toHaveCount(1)
  await expect(pencil).toHaveAccessibleName('Filter „Alles offen“ bearbeiten')
  await filterButtons(page).nth(1).click()
  await expect(pencil).toHaveCount(1)
  await expect(pencil).toHaveAccessibleName('Filter „Ohne Epics“ bearbeiten')
  await expect(pencil).toHaveAttribute('title', 'Filter „Ohne Epics“ bearbeiten')
  await expect(jiraWindow(page).getByTestId('jira-legend')).toContainText('5 Tickets')

  // The keyboard gets there with Tab, right after the chip.
  await filterButtons(page).nth(1).focus()
  await page.keyboard.press('Tab')
  await expect(pencil).toBeFocused()

  // The dialog opens with the values of the filter; saving changes the list at once.
  await pencil.click()
  await expect(dialog.getByRole('heading', { name: 'Filter bearbeiten' })).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveValue('Ohne Epics')
  await expect(dialog.getByLabel('Story')).toBeChecked()
  await expect(dialog.getByLabel('Epic', { exact: true })).not.toBeChecked()
  await dialog.getByLabel('Epic', { exact: true }).check()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(jiraWindow(page).getByTestId('jira-legend')).toContainText('7 Tickets')

  // The context menu stays.
  await filterButtons(page).nth(1).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Bearbeiten …' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Umbenennen …' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Löschen' })).toBeVisible()
  expect(errors).toEqual([])
})

test('closes the filter dialog by a click outside of it only, and gives the focus back (IDE-159)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const dialog = jiraWindow(page).getByTestId('jira-filter-dialog')
  const pencil = jiraWindow(page).getByTestId('jira-filter-edit')

  // Opened with the keyboard: a click does not focus a button on every system.
  await pencil.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Name').fill('Meine Eingabe')
  const box = await dialog.boundingBox()
  if (!box) throw new Error('The filter dialog is not on the page.')

  // The padding between the border and the form is part of the dialog: a click there keeps it.
  await page.mouse.click(box.x + 6, box.y + 6)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveValue('Meine Eingabe')

  // The criteria do not scroll inside the dialog, which scrolls itself.
  const scrolling = await dialog
    .locator('fieldset')
    .evaluateAll((all) => all.map((each) => getComputedStyle(each).overflowY))
  expect(scrolling).toEqual(['visible', 'visible', 'visible'])

  // A click on the dimmed area outside of the dialog cancels it, and the focus goes back.
  await page.mouse.click(box.x - 8, box.y + box.height / 2)
  await expect(dialog).toHaveCount(0)
  await expect(pencil).toBeFocused()

  // Escape cancels too, and gives the focus back as well.
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(pencil).toBeFocused()
  await expect(jiraWindow(page)).toBeVisible()
  expect(errors).toEqual([])
})

test('cuts long account, filter and status names short with "…" without pushing others out (IDE-157)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  for (const name of [longEmail, longStatus]) expect(name.length).toBeGreaterThanOrEqual(80)
  expect(longFilter).toHaveLength(60)
  await endurance.openProjects('ide')
  await railButton(page).click()
  await signIn(page, goodToken, longEmail)
  const window = jiraWindow(page)
  await window.getByLabel('Jira-Projekt dieses Projekts').fill('long')
  await window.getByRole('button', { name: 'Übernehmen' }).click()
  await expect(rows(page)).toHaveCount(2)
  await window.getByRole('button', { name: '+ Filter anlegen' }).click()
  const dialog = window.getByTestId('jira-filter-dialog')
  await dialog.getByLabel('Name').fill(longFilter)
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(dialog).toHaveCount(0)

  // The window at its narrowest: the handle at the bottom right is pulled to the left.
  const wide = await window.boundingBox()
  if (!wide) throw new Error('The Jira window is not on the page.')
  const grip = { x: wide.x + wide.width - 5, y: wide.y + wide.height - 5 }
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await page.mouse.move(grip.x - 120, grip.y, { steps: 4 })
  await page.mouse.move(grip.x - 300, grip.y, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await window.boundingBox())?.width ?? 0).toBeLessThan(400)
  const bounds = await window.boundingBox()
  if (!bounds) throw new Error('The Jira window is not on the page.')
  /** Whether the text of the element is cut with an ellipsis on one line, inside the window. */
  const cut = (locator: Locator) =>
    locator.evaluate((element, windowRight) => {
      const style = getComputedStyle(element)
      return {
        ellipsis: style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap',
        cut: element.scrollWidth > element.clientWidth,
        right: element.getBoundingClientRect().right,
        height: element.getBoundingClientRect().height,
        windowRight,
      }
    }, bounds.x + bounds.width)

  // The account: its buttons stay whole at the right.
  const account = await cut(window.locator('.account > .muted'))
  expect(account).toMatchObject({ ellipsis: true, cut: true })
  const signOut = await window.getByRole('button', { name: 'Abmelden' }).boundingBox()
  expect((signOut?.x ?? 0) + (signOut?.width ?? 0)).toBeLessThanOrEqual(bounds.x + bounds.width)
  // One line of the small button (24 px), not two.
  expect(signOut?.height).toBe(24)

  // The filter keeps its height of one line and stays inside the window.
  const filter = await cut(window.getByTestId('jira-filter').filter({ hasText: 'Alle Tickets' }))
  expect(filter).toMatchObject({ ellipsis: true, cut: true, height: 26 })
  expect(filter.right).toBeLessThanOrEqual(filter.windowRight)

  // The status is cut, and the title still has room; the row does not run over.
  const status = await cut(rows(page).last().locator('.status'))
  expect(status).toMatchObject({ ellipsis: true, cut: true })
  expect(status.right).toBeLessThanOrEqual(status.windowRight)
  const title = await rows(page).last().locator('.title').boundingBox()
  // 69 px with the scroll bars of a trackpad, 54 where a mouse makes them take room (as in CI).
  expect(title?.width ?? 0).toBeGreaterThan(45)
  expect(errors).toEqual([])
})

test('refreshes the list without losing the view', async ({ endurance }) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const ide = projects['IDE'] as { open: unknown[]; done: unknown[] }
  const saved = [...ide.open]
  const refresh = jiraWindow(page).getByTestId('jira-refresh')
  const search = jiraWindow(page).getByRole('searchbox', { name: 'Tickets suchen' })
  try {
    // A view to keep: the filter without epics, a search, and the first epic folded.
    await filterButtons(page).nth(1).click()
    await search.fill('Ticket')
    await rows(page).first().getByRole('button', { name: 'Zuklappen' }).click()
    await expect(rows(page)).toHaveText([/Jira-Fenster/, /^Ohne Epic$/, /IDE-3Drittes TicketZur Entwicklung/])
    await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'false')
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveText('Aktualisieren')

    // Changed in the browser meanwhile: a ticket in another status, and a new one.
    ide.open[3] = issue('IDE-3', 'Drittes Ticket', 'Story', 'In Arbeit')
    ide.open.push(issue('IDE-20', 'Viertes Ticket', 'Story', 'Zur Entwicklung ausgewählt'))
    delayMs = 800
    await refresh.click()

    // While it loads, the old list stays, the button is off, and the state is announced.
    await expect(refresh).toBeDisabled()
    await expect(refresh).toHaveText('Wird aktualisiert …')
    await expect(jiraWindow(page).getByRole('status')).toHaveText('Tickets werden aktualisiert …')
    await expect(rows(page)).toHaveCount(3)
    await expect(rows(page).last()).toContainText('Zur Entwicklung ausgewählt')
    delayMs = 0

    // Then the new state is there, and the view is as it was.
    await expect(rows(page)).toHaveCount(4, { timeout: 10_000 })
    await expect(rows(page)).toHaveText([
      /Jira-Fenster/,
      /^Ohne Epic$/,
      /IDE-3Drittes TicketIn Arbeit/,
      /IDE-20Viertes TicketZur Entwicklung/,
    ])
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveText('Aktualisieren')
    await expect(search).toHaveValue('Ticket')
    await expect(filterButtons(page).nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'false')
  } finally {
    delayMs = 0
    ide.open.splice(0, ide.open.length, ...saved)
  }
  expect(errors).toEqual([])
})

/** Drags a filter tab with the mouse onto the left or right edge of another one and lets go. */
async function dragFilter(
  page: Page,
  source: Locator,
  target: Locator,
  edge: 'before' | 'after',
  drop = true,
): Promise<void> {
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('A filter tab is not on the page.')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 3 })
  await page.mouse.move(
    edge === 'before' ? to.x + 3 : to.x + to.width - 3,
    to.y + to.height / 2,
    { steps: 8 },
  )
  if (drop) await page.mouse.up()
}

test('reorders the filter tabs by dragging and from the context menu, and keeps the order', async ({
  endurance,
}) => {
  const { page, errors, tempDir, userData } = endurance
  await openTree(endurance)
  const dialog = jiraWindow(page).getByTestId('jira-filter-dialog')
  const marker = jiraWindow(page).getByTestId('jira-filter-drop-marker')
  const tab = (name: string): Locator => filterButtons(page).filter({ hasText: name })

  for (const [name, kind] of [
    ['Nur Bugs', 'Bug'],
    ['Nur Storys', 'Story'],
  ]) {
    await jiraWindow(page).getByRole('button', { name: '+ Filter anlegen' }).click()
    await dialog.getByLabel('Name').fill(name as string)
    await dialog.getByLabel(kind as string).check()
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(dialog).toHaveCount(0)
  }
  await tab('Ohne Epics').click()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Ohne Epics', 'Nur Bugs', 'Nur Storys'])
  await expect(tab('Ohne Epics')).toHaveAttribute('aria-current', 'true')

  // Dragging: the marker shows where it lands, the filter in use stays in use, and nothing is
  // chosen by the click that ends the drag.
  await dragFilter(page, tab('Nur Storys'), tab('Ohne Epics'), 'before', false)
  await expect(marker).toBeVisible()
  // The dragged tab holds the pointer, so a release outside of the window still reaches it.
  expect(await tab('Nur Storys').evaluate((element) => element.hasPointerCapture(1))).toBe(true)
  await page.mouse.up()
  await expect(marker).toHaveCount(0)
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Storys', 'Ohne Epics', 'Nur Bugs'])
  await expect(tab('Ohne Epics')).toHaveAttribute('aria-current', 'true')
  await expect(tab('Nur Storys')).not.toHaveAttribute('aria-current', 'true')

  // "Alle" cannot be dragged, and nothing can be dropped in front of it.
  await dragFilter(page, tab('Alles offen'), tab('Nur Bugs'), 'after')
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Storys', 'Ohne Epics', 'Nur Bugs'])
  await dragFilter(page, tab('Nur Bugs'), tab('Alles offen'), 'before')
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Bugs', 'Nur Storys', 'Ohne Epics'])

  // Escape lets go without moving anything, and the window stays.
  await dragFilter(page, tab('Nur Bugs'), tab('Ohne Epics'), 'after', false)
  await expect(marker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(marker).toHaveCount(0)
  // The button of the mouse may stay down for a while: a page out of sight runs its timers once a
  // second, so this is longer than any of them.
  await page.waitForTimeout(1500)
  await page.mouse.up()
  await expect(jiraWindow(page)).toBeVisible()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Bugs', 'Nur Storys', 'Ohne Epics'])
  await expect(tab('Nur Bugs')).not.toHaveAttribute('aria-current', 'true')

  // A press that hardly moves is still a click.
  const storys = await tab('Nur Storys').boundingBox()
  if (!storys) throw new Error('A filter tab is not on the page.')
  await page.mouse.move(storys.x + 20, storys.y + 10)
  await page.mouse.down()
  await page.mouse.move(storys.x + 22, storys.y + 10)
  await page.mouse.up()
  await expect(tab('Nur Storys')).toHaveAttribute('aria-current', 'true')
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Bugs', 'Nur Storys', 'Ohne Epics'])

  // The context menu: "Nach links" and "Nach rechts", grey at the edges, and "Alle" has neither.
  await tab('Alles offen').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Nach links' })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: 'Nach rechts' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await tab('Nur Bugs').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Nach links' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Nach rechts' }).click()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Storys', 'Nur Bugs', 'Ohne Epics'])
  await expect(tab('Nur Bugs')).toBeFocused()
  await expect(tab('Nur Storys')).toHaveAttribute('aria-current', 'true')
  await tab('Ohne Epics').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Nach rechts' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Nach links' }).click()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Storys', 'Ohne Epics', 'Nur Bugs'])
  await expect(tab('Ohne Epics')).toBeFocused()

  // Closing and opening the window again, and a restart, keep the order.
  await page.keyboard.press('Escape')
  await expect(jiraWindow(page)).toHaveCount(0)
  await railButton(page).click()
  await expect(filterButtons(page)).toHaveText(['Alles offen', 'Nur Storys', 'Ohne Epics', 'Nur Bugs'])
  await endurance.app.close()
  const { app, page: again } = await launchApp(userData, join(tempDir, 'zsh'), {
    ENDURANCE_JIRA_BASE_URL: `http://127.0.0.1:${port}`,
  })
  try {
    await railButton(again).click()
    await expect(filterButtons(again)).toHaveText(['Alles offen', 'Nur Storys', 'Ohne Epics', 'Nur Bugs'])
    await expect(filterButtons(again).nth(1)).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
  expect(errors).toEqual([])
})

test('resizes the window by its handle without closing it, and closes by a click outside only', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('ide')
  await railButton(page).click()
  const window = jiraWindow(page)
  await expect(window).toBeVisible()
  const before = await window.boundingBox()
  if (!before) throw new Error('The Jira window is not on the page.')

  // The handle is drawn at the dialog's bottom right: pressing there and dragging resizes.
  const grip = { x: before.x + before.width - 5, y: before.y + before.height - 5 }
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await page.mouse.move(grip.x + 30, grip.y + 20, { steps: 4 })
  await page.mouse.move(grip.x + 60, grip.y + 40, { steps: 4 })
  await page.mouse.up()
  await expect(window).toBeVisible()
  await expect
    .poll(async () => (await window.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before.width + 40)
  const after = await window.boundingBox()
  expect(after?.height ?? 0).toBeGreaterThan(before.height + 20)

  // The border is part of the window, too: a click on it does not close.
  await page.mouse.click(after ? after.x + after.width - 0.5 : 0, after ? after.y + 100 : 0)
  await expect(window).toBeVisible()

  // A click on the backdrop, outside of the window's rectangle, closes it as before.
  await page.mouse.click(10, 500)
  await expect(window).toHaveCount(0)
  expect(errors).toEqual([])
})

test('shows the tickets at once when the window opens again, and updates them in the background', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const ide = projects['IDE'] as { open: unknown[]; done: unknown[] }
  const saved = [...ide.open]
  const window = jiraWindow(page)
  const third = rows(page).filter({ hasText: 'IDE-3' })
  try {
    await openTree(endurance)
    await expect(third).toContainText('Zur Entwicklung ausgewählt')
    await page.keyboard.press('Escape')
    await expect(window).toHaveCount(0)

    // Changed in the browser meanwhile; Jira answers slowly, so the window can be seen waiting.
    ide.open[3] = issue('IDE-3', 'Drittes Ticket', 'Story', 'In Arbeit')
    delayMs = 1500
    await railButton(page).click()
    await expect(window).toBeVisible()

    // At once, not after the answer: the old tickets, no "Lädt …", and the refresh at work.
    expect(await rows(page).count()).toBe(8)
    expect(await window.getByText('Tickets werden geladen …').count()).toBe(0)
    await expect(third).toContainText('Zur Entwicklung ausgewählt')
    await expect(window.getByTestId('jira-refresh')).toHaveText('Wird aktualisiert …')
    delayMs = 0

    // Then the new state is there.
    await expect(third).toContainText('In Arbeit', { timeout: 10_000 })
    await expect(window.getByTestId('jira-refresh')).toHaveText('Aktualisieren')
    await expect(rows(page)).toHaveCount(8)
  } finally {
    delayMs = 0
    ide.open.splice(0, ide.open.length, ...saved)
  }
  expect(errors).toEqual([])
})

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
}

/** Asks the editor for a file, with the call that the file tree uses; there is no click for it here. */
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

const pinButton = (page: Page): Locator =>
  jiraWindow(page).getByRole('button', { name: 'Anheften', exact: true })
const modalDialogs = (page: Page): Promise<number> =>
  page.evaluate(() => document.querySelectorAll('dialog:modal').length)

test('pins the window so that the workbench stays usable, and unpins it again', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  await openFile(page, root, 'notes.txt')
  const editor = page.getByRole('textbox', { name: 'notes.txt', exact: true })
  await expect(editor).toBeVisible()

  await railButton(page).click()
  const window = jiraWindow(page)
  await expect(window).toBeVisible()
  const placed = await window.boundingBox()

  // The button has a name, a tooltip and a state; unpinned, the window is modal as before.
  await expect(pinButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(pinButton(page)).toHaveAttribute('title', /Anheften/)
  expect(await modalDialogs(page)).toBe(1)

  // Pinned: the window stays, the surface below is not blocked or dimmed, and the window is on top.
  await pinButton(page).click()
  await expect(pinButton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(window).toBeVisible()
  expect(await modalDialogs(page)).toBe(0)
  expect(await window.boundingBox()).toEqual(placed)
  expect(
    await window.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return hit !== null && element.contains(hit)
    }),
  ).toBe(true)

  // A click into the editor and typing there: the window stays, the text lands in the editor.
  const area = await editor.boundingBox()
  if (!area || !placed) throw new Error('The editor or the window is not on the page.')
  await editor.click({ position: { x: area.width - 30, y: 10 } })
  await page.keyboard.type('typed while pinned ')
  await expect(window).toBeVisible()
  await expect(editor.locator('.cm-line').first()).toContainText('typed while pinned')

  // Unpinned: modal again, and a click beside the window closes it.
  await pinButton(page).click()
  await expect(pinButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(window).toBeVisible()
  expect(await modalDialogs(page)).toBe(1)
  await page.mouse.click(10, 500)
  await expect(window).toHaveCount(0)
  expect(errors).toEqual([])
})

test('closes a pinned window with Escape only from inside, and with the icon always; keeps it pinned', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  await openFile(page, root, 'notes.txt')
  const editor = page.getByRole('textbox', { name: 'notes.txt', exact: true })
  await expect(editor).toBeVisible()
  const window = jiraWindow(page)

  await railButton(page).click()
  await pinButton(page).click()
  await expect(pinButton(page)).toHaveAttribute('aria-pressed', 'true')

  // Escape in the editor leaves the window alone; Escape in the window closes it.
  const area = await editor.boundingBox()
  if (!area) throw new Error('The editor is not on the page.')
  await editor.click({ position: { x: area.width - 30, y: 10 } })
  await page.keyboard.press('Escape')
  await expect(window).toBeVisible()
  await pinButton(page).focus()
  await page.keyboard.press('Escape')
  await expect(window).toHaveCount(0)

  // It is still pinned when it opens again, and the icon closes it from anywhere.
  await railButton(page).click()
  await expect(pinButton(page)).toHaveAttribute('aria-pressed', 'true')
  expect(await modalDialogs(page)).toBe(0)
  await editor.click({ position: { x: area.width - 30, y: 10 } })
  await railButton(page).click()
  await expect(window).toHaveCount(0)

  // "Schließen" closes it, too.
  await railButton(page).click()
  await window.getByRole('button', { name: 'Schließen' }).click()
  await expect(window).toHaveCount(0)
  expect(errors).toEqual([])
})

test('keeps the list when refreshing fails, and says what the state of it is (IDE-194)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const window = jiraWindow(page)

  await new Promise<void>((done) => server.close(() => done()))
  try {
    await window.getByTestId('jira-refresh').click()
    const alert = window.getByTestId('jira-refresh-failed')
    await expect(alert).toContainText('Aktualisieren fehlgeschlagen. Stand von ')
    await expect(alert).toContainText('Keine Verbindung zu Jira')
    // The list is still there, with its filters.
    await expect(rows(page)).toHaveCount(8)
    await expect(window.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  } finally {
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  }

  await window.getByRole('button', { name: 'Erneut versuchen' }).click()
  await expect(window.locator('[data-notice]')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(8)
  expect(errors.filter((message) => !message.includes('Failed to load resource'))).toEqual([])
})

test('asks before signing out, and signs in again with the account filled in (IDE-194)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const window = jiraWindow(page)
  const signOut = window.getByRole('button', { name: 'Abmelden', exact: true })
  // The example is no key of this repository.
  await expect(window.getByLabel('Jira-Projekt dieses Projekts')).toHaveAttribute(
    'placeholder',
    'PROJ',
  )

  // Cancelling leaves everything as it was, and the cursor on the button.
  await signOut.click()
  await expect(window.getByRole('group', { name: 'Abmelden?' })).toContainText(
    'Atlassian zeigt den Token nie wieder',
  )
  await window.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(window.getByRole('group', { name: 'Abmelden?' })).toHaveCount(0)
  await expect(signOut).toBeFocused()
  await expect(rows(page)).toHaveCount(8)

  // The token expires: the list stays, and trying again would not help, so the way is a new sign-in.
  expired = true
  await window.getByTestId('jira-refresh').click()
  await expect(window.getByTestId('jira-refresh-failed')).toContainText('Aktualisieren fehlgeschlagen')
  await expect(window.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0)
  await expect(rows(page)).toHaveCount(8)
  await window.getByRole('button', { name: 'Neu anmelden' }).click()
  await expect(window.getByLabel('Jira-Adresse')).toHaveValue('mock.atlassian.net')
  await expect(window.getByLabel('E-Mail')).toHaveValue(email)
  await expect(window.getByLabel('API-Token')).toHaveValue('')

  expired = false
  await window.getByLabel('API-Token').fill(goodToken)
  await window.getByRole('button', { name: 'Anmelden' }).click()
  await expect(rows(page)).toHaveCount(8)
  await expect(window.locator('[data-notice]')).toHaveCount(0)
  expect(errors.filter((message) => !message.includes('Failed to load resource'))).toEqual([])
})

test('does not keep the token in the field after a sign-in that failed (IDE-142)', async ({
  endurance,
}) => {
  const { page } = endurance
  await endurance.openProjects('ide')
  await railButton(page).click()
  const window = jiraWindow(page)

  // Not a Jira Cloud address: refused before anything is asked.
  await window.getByLabel('Jira-Adresse').fill('jira.example.com')
  await window.getByLabel('E-Mail').fill(email)
  await window.getByLabel('API-Token').fill(goodToken)
  await window.getByRole('button', { name: 'Anmelden' }).click()

  await expect(window.getByTestId('jira-sign-in-error')).toContainText('Die Adresse ist ungültig')
  await expect(window.getByLabel('API-Token')).toHaveValue('')
  await expect(window.getByLabel('E-Mail')).toHaveValue(email)
  expect(requests).toEqual([])
})

test('says so when the saved account cannot be used, and keeps the rest of the file (IDE-142)', async ({
  endurance,
}) => {
  const { page, userData } = endurance
  // A sign-in from before the address was limited to Jira Cloud, with the token of a test run.
  writeFileSync(
    join(userData, 'jira.json'),
    JSON.stringify({
      account: {
        site: 'jira.example.com',
        email: 'old@example.com',
        token: Buffer.from(goodToken).toString('base64'),
      },
      projectKeys: {},
      views: { IDE: { collapsed: ['IDE-1'], filters: [], activeFilter: 'all' } },
    }),
  )
  await endurance.openProjects('ide')
  await railButton(page).click()
  const window = jiraWindow(page)

  await expect(window.getByTestId('jira-unusable')).toContainText('Die gespeicherte Anmeldung gilt nicht mehr')
  await expect(window.getByLabel('E-Mail')).toHaveValue('old@example.com')
  await expect(window.getByLabel('Jira-Adresse')).toHaveValue('')
  expect(requests, 'the token went nowhere').toEqual([])
  expect(readFileSync(join(userData, 'jira.json'), 'utf8')).toContain('IDE-1')
})

/** What has the focus: the test id or the accessible name of the element, or "body". */
const focusedName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement
    if (element === null || element === document.body) return 'body'
    return element.getAttribute('data-testid') ?? element.textContent?.trim() ?? element.tagName
  })

test('keeps the focus in the window when "Erneut versuchen" and "Zurück zu" take their buttons away (IDE-171)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await openTree(endurance)
  const window = jiraWindow(page)

  // No ticket matches: the way back is a button that goes with the message.
  await window.getByRole('searchbox', { name: 'Tickets suchen' }).fill('gibt-es-nicht')
  const back = window.getByRole('button', { name: /^Zurück zu/ })
  await back.focus()
  await back.press('Enter')
  await expect(back).toHaveCount(0)
  await expect(rows(page)).toHaveCount(8)
  await expect.poll(() => focusedName(page)).not.toBe('body')
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid="jira-window"]') !== null)).toBe(
    true,
  )

  // The list cannot be loaded: "Erneut versuchen" starts loading, and the message is gone.
  await new Promise<void>((done) => server.close(() => done()))
  try {
    await window.getByRole('button', { name: 'Übernehmen' }).click()
    await expect(window.getByTestId('jira-list-problem')).toContainText('Keine Verbindung zu Jira')
  } finally {
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  }
  const retry = window.getByRole('button', { name: 'Erneut versuchen' })
  await retry.focus()
  await retry.press('Enter')
  await expect(retry).toHaveCount(0)
  await expect(rows(page)).toHaveCount(8)
  await expect.poll(() => focusedName(page)).not.toBe('body')
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid="jira-window"]') !== null)).toBe(
    true,
  )
  expect(errors.filter((message) => !message.includes('Failed to load resource'))).toEqual([])
})
