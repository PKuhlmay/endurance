import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adfToText } from '../../src/main/jira/adf'
import { createJiraClient, JiraError } from '../../src/main/jira/client'
import { parseProjectKey, parseSite, sanitizeView } from '../../src/main/jira/input'
import { openJiraStore, type TokenCipher } from '../../src/main/jira/store'
import { defaultJiraView } from '../../src/shared/jira'

const credentials = { site: 'example.atlassian.net', email: 'me@example.com', token: 's3cret' }

describe('what the user types', () => {
  it.each([
    ['example.atlassian.net', 'example.atlassian.net'],
    ['  Example.Atlassian.net', 'example.atlassian.net'],
    ['https://example.atlassian.net/jira/software/projects/IDE', 'example.atlassian.net'],
    ['http://example.atlassian.net', null],
    ['example.atlassian.net:8443', null],
    // Jira Cloud only, as the README says: the token goes nowhere else (IDE-142).
    ['example.com', null],
    ['jira.example.com', null],
    ['192.168.0.1', null],
    ['10.0.0.1', null],
    ['localhost', null],
    ['atlassian.net', null],
    ['evilatlassian.net', null],
    ['example.atlassian.net.evil.com', null],
    ['https://evil.com/example.atlassian.net', null],
    ['not a host', null],
    ['user@example.atlassian.net', null],
    ['', null],
  ])('reads the instance %j as %j', (input, site) => {
    expect(parseSite(input)).toBe(site)
  })

  it.each([
    ['IDE', 'IDE'],
    [' ide ', 'IDE'],
    ['GARDEN', 'GARDEN'],
    ['IDE-65', null],
    ['1AB', null],
    ['I', null],
    ['', null],
  ])('reads the project key %j as %j', (input, key) => {
    expect(parseProjectKey(input)).toBe(key)
  })
})

describe('the description of a ticket', () => {
  it('becomes plain text, with lists and line breaks', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', content: [{ type: 'text', text: 'Ziel' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Eins' },
            { type: 'hardBreak' },
            { type: 'text', text: 'zwei' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] },
          ],
        },
      ],
    }

    expect(adfToText(doc)).toBe('Ziel\n\nEins\nzwei\n\n• a\n• b')
  })

  it('is empty without one, or with something that is no document', () => {
    expect(adfToText(null)).toBe('')
    expect(adfToText('text')).toBe('')
    expect(adfToText({ type: 'doc', content: [] })).toBe('')
  })
})

describe('the Jira client', () => {
  const issue = (key: string, status = 'In Arbeit') => ({
    key,
    fields: {
      summary: `Ticket ${key}`,
      issuetype: { name: 'Story' },
      status: { name: status },
      description: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Text' }] }],
      },
    },
  })
  const answer = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status })

  const clientWith = (fetchImpl: typeof fetch) =>
    createJiraClient(fetchImpl, (site) => `https://${site}`)

  it('lists the open tickets of a project, authenticated with the token', async () => {
    const fetchMock = vi.fn(async () => answer(200, { issues: [issue('IDE-1'), issue('IDE-2')] }))

    const { issues, doneChildren } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

    const expected = {
      summary: '',
      type: 'Story',
      kind: 'story',
      status: 'In Arbeit',
      statusCategory: 'indeterminate',
      parent: null,
      description: 'Text',
    }
    expect(issues).toEqual([
      { ...expected, key: 'IDE-1', summary: 'Ticket IDE-1' },
      { ...expected, key: 'IDE-2', summary: 'Ticket IDE-2' },
    ])
    expect(doneChildren).toEqual({})
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://example.atlassian.net/rest/api/3/search/jql')
    expect(parsed.searchParams.get('jql')).toBe(
      'project = "IDE" AND statusCategory != Done ORDER BY status ASC, key ASC',
    )
    expect(init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('me@example.com:s3cret').toString('base64')}`,
    })
    // A redirect must not carry the token to another host.
    expect(init.redirect).toBe('error')
  })

  it('follows the pages of a long list', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer(200, { issues: [issue('IDE-1')], nextPageToken: 'next' }))
      .mockResolvedValueOnce(answer(200, { issues: [issue('IDE-2')] }))

    const { issues } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

    expect(issues.map(({ key }) => key)).toEqual(['IDE-1', 'IDE-2'])
    expect(new URL(fetchMock.mock.calls[1]?.[0] as string).searchParams.get('nextPageToken')).toBe(
      'next',
    )
  })

  it('has no description for a ticket without one', async () => {
    const bare = { key: 'IDE-3', fields: { ...issue('IDE-3').fields, description: null } }
    const fetchMock = vi.fn(async () => answer(200, { issues: [bare] }))

    const { issues } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

    expect(issues[0]?.description).toBe('')
  })

  describe('the tree', () => {
    const typed = (
      key: string,
      type: { name: string; hierarchyLevel?: number },
      parent?: string,
      category = 'new',
    ) => ({
      key,
      fields: {
        summary: key,
        issuetype: type,
        status: { name: 'Offen', statusCategory: { key: category } },
        ...(parent ? { parent: { key: parent } } : {}),
      },
    })
    const epic = { name: 'Epic', hierarchyLevel: 1 }
    const story = { name: 'Story', hierarchyLevel: 0 }
    const subtask = { name: 'Unteraufgabe', hierarchyLevel: -1 }

    it.each([
      [{ name: 'Epic', hierarchyLevel: 1 }, 'epic'],
      [{ name: 'Whatever', hierarchyLevel: -1 }, 'subtask'],
      [{ name: 'Fehler', hierarchyLevel: 0 }, 'bug'],
      [{ name: 'Bug' }, 'bug'],
      [{ name: 'Sub-task' }, 'subtask'],
      [{ name: 'Teilaufgabe' }, 'subtask'],
      [{ name: 'Story' }, 'story'],
      [{ name: 'Aufgabe', hierarchyLevel: 0 }, 'task'],
    ])('reads the type %j as %s', async (type, kind) => {
      const fetchMock = vi.fn(async () => answer(200, { issues: [typed('IDE-1', type)] }))

      const { issues } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

      expect(issues[0]?.kind).toBe(kind)
    })

    it('fetches a done epic with open children, and counts the done children of each epic', async () => {
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const jql = new URL(String(input)).searchParams.get('jql') ?? ''
        if (jql.startsWith('project'))
          return answer(200, {
            issues: [typed('IDE-2', story, 'IDE-1'), typed('IDE-3', subtask, 'IDE-2')],
          })
        if (jql.startsWith('key in (IDE-1)'))
          return answer(200, { issues: [typed('IDE-1', epic, undefined, 'done')] })
        return answer(200, { issues: [typed('IDE-8', story, 'IDE-1', 'done'), typed('IDE-9', story, 'IDE-1', 'done')] })
      })

      const { issues, doneChildren } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

      expect(issues.map(({ key, parent, statusCategory }) => [key, parent, statusCategory])).toEqual([
        ['IDE-2', 'IDE-1', 'new'],
        ['IDE-3', 'IDE-2', 'new'],
        ['IDE-1', null, 'done'],
      ])
      expect(doneChildren).toEqual({ 'IDE-1': 2 })
      const jqls = fetchMock.mock.calls.map(
        ([input]) => new URL(String(input)).searchParams.get('jql') ?? '',
      )
      expect(jqls[1]).toBe('key in (IDE-1) ORDER BY key ASC')
      expect(jqls[2]).toBe('parent in (IDE-1) AND statusCategory = Done ORDER BY key ASC')
    })

    it('asks for nothing more when no ticket has a parent and there is no epic', async () => {
      const fetchMock = vi.fn(async () => answer(200, { issues: [typed('IDE-1', story)] }))

      await clientWith(fetchMock).openIssues(credentials, 'IDE')

      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [404, 'not-found'],
    [400, 'not-found'],
    [500, 'failed'],
  ])('names the problem of a %i answer %s', async (status, problem) => {
    const fetchMock = vi.fn(async () => answer(status, {}))

    const error = await clientWith(fetchMock)
      .openIssues(credentials, 'IDE')
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(JiraError)
    expect((error as JiraError).problem).toBe(problem)
  })

  describe('when Jira does not answer as hoped (IDE-152)', () => {
    const child = (key: string, parent: string, category = 'new') => ({
      key,
      fields: {
        summary: key,
        issuetype: { name: 'Story', hierarchyLevel: 0 },
        status: { name: 'Offen', statusCategory: { key: category } },
        parent: { key: parent },
      },
    })
    const epicIssue = (key: string, category = 'done') => ({
      key,
      fields: {
        summary: key,
        issuetype: { name: 'Epic', hierarchyLevel: 1 },
        status: { name: 'Offen', statusCategory: { key: category } },
      },
    })
    const jqlOf = (input: string | URL | Request): string =>
      new URL(String(input)).searchParams.get('jql') ?? ''
    const keysOf = (jql: string): string[] =>
      (/\(([^)]*)\)/.exec(jql)?.[1] ?? '').split(',').map((each) => each.trim())

    it('loses only the parent that is not there, not the list', async () => {
      // Jira answers 400 for a "key in (…)" that names a ticket that does not exist or that the
      // account may not see.
      const hidden = new Set(['IDE-1', 'IDE-77'])
      const visible = new Map([['IDE-5', epicIssue('IDE-5')]])
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const jql = jqlOf(input)
        if (jql.startsWith('project'))
          return answer(200, {
            issues: [child('IDE-2', 'IDE-1'), child('IDE-3', 'IDE-5'), child('IDE-4', 'IDE-77')],
          })
        if (jql.startsWith('key in')) {
          const asked = keysOf(jql)
          if (asked.some((key) => hidden.has(key))) return answer(400, {})
          return answer(200, { issues: asked.flatMap((key) => visible.get(key) ?? []) })
        }
        return answer(200, { issues: [] })
      })

      const result = await clientWith(fetchMock)
        .openIssues(credentials, 'IDE')
        .catch((cause: unknown) => cause)

      expect(result).not.toBeInstanceOf(Error)
      const { issues } = result as Awaited<ReturnType<ReturnType<typeof clientWith>['openIssues']>>
      expect(issues.map(({ key }) => key).sort()).toEqual(['IDE-2', 'IDE-3', 'IDE-4', 'IDE-5'])
    })

    it('asks for the parents in groups, and for an epic\'s done children in groups', async () => {
      const total = 120
      const keys = Array.from({ length: total }, (_, index) => index + 1)
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const jql = jqlOf(input)
        if (jql.startsWith('project'))
          return answer(200, { issues: keys.map((n) => child(`IDE-${n}`, `IDE-${1000 + n}`)) })
        if (jql.startsWith('key in'))
          return answer(200, { issues: keysOf(jql).map((key) => epicIssue(key)) })
        // The done children of each epic: one each.
        return answer(200, { issues: keysOf(jql).map((key) => child(`X-${key}`, key, 'done')) })
      })

      const { issues, doneChildren } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

      const asked = fetchMock.mock.calls.map(([input]) => jqlOf(input)).filter((jql) => !jql.startsWith('project'))
      expect(Math.max(...asked.map((jql) => keysOf(jql).length))).toBeLessThanOrEqual(50)
      expect(issues).toHaveLength(total * 2)
      expect(Object.keys(doneChildren)).toHaveLength(total)
      for (const call of fetchMock.mock.calls) expect(String(call[0]).length).toBeLessThan(2000)
    })

    it('asks for the groups of one kind side by side, not one after the other (IDE-187)', async () => {
      const total = 120
      const keys = Array.from({ length: total }, (_, index) => index + 1)
      let running = 0
      let peak = 0
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const jql = jqlOf(input)
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        if (jql.startsWith('project'))
          return answer(200, { issues: keys.map((n) => child(`IDE-${n}`, `IDE-${1000 + n}`)) })
        if (jql.startsWith('key in'))
          return answer(200, { issues: keysOf(jql).map((key) => epicIssue(key)) })
        return answer(200, { issues: keysOf(jql).map((key) => child(`X-${key}`, key, 'done')) })
      })

      const { issues, doneChildren } = await clientWith(fetchMock).openIssues(credentials, 'IDE')

      // The parents come in three groups, the done children of 240 epics in five.
      expect(peak).toBeGreaterThanOrEqual(3)
      // The result is the same as when they come one by one, and in the same order.
      expect(issues.map(({ key }) => key).slice(total, total + 3)).toEqual([
        'IDE-1001',
        'IDE-1002',
        'IDE-1003',
      ])
      expect(Object.keys(doneChildren)).toHaveLength(total)
    })

    it('does not ask again for a parent it was told it cannot have', async () => {
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const jql = jqlOf(input)
        if (jql.startsWith('project')) return answer(200, { issues: [child('IDE-2', 'IDE-1')] })
        return answer(400, {})
      })

      const result = await clientWith(fetchMock)
        .openIssues(credentials, 'IDE')
        .catch((cause: unknown) => cause)

      expect(result).not.toBeInstanceOf(Error)
      const { issues } = result as Awaited<ReturnType<ReturnType<typeof clientWith>['openIssues']>>
      expect(issues.map(({ key }) => key)).toEqual(['IDE-2'])
      const asked = fetchMock.mock.calls.map(([input]) => jqlOf(input))
      expect(asked.filter((jql) => jql.startsWith('key in'))).toHaveLength(1)
    })

    it('still fails for a 400 on the project itself', async () => {
      const fetchMock = vi.fn(async () => answer(400, {}))

      await expect(clientWith(fetchMock).openIssues(credentials, 'IDE')).rejects.toMatchObject({
        problem: 'not-found',
      })
    })

    it('gives every request a timeout, and says offline when it runs out', async () => {
      const hanging = vi.fn(
        (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
          new Promise((resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'TimeoutError')))
            // Without a signal the request would hang for ever; this lets the test see that.
            setTimeout(() => resolve(answer(200, { issues: [] })), 300)
          }),
      )
      const client = createJiraClient(hanging as unknown as typeof fetch, (site) => `https://${site}`, {
        timeoutMs: 30,
      })

      const error = await client.openIssues(credentials, 'IDE').catch((cause: unknown) => cause)

      expect(error).toBeInstanceOf(JiraError)
      expect((error as JiraError).problem).toBe('offline')
    })

    it('names a 429 as too many requests, not as a general failure', async () => {
      const fetchMock = vi.fn(async () => answer(429, {}))

      const error = await clientWith(fetchMock)
        .openIssues(credentials, 'IDE')
        .catch((cause: unknown) => cause)

      expect((error as JiraError).problem).toBe('rate-limited')
    })

    it('says that the list is cut off when there are more pages than it reads', async () => {
      const fetchMock = vi.fn(async () =>
        answer(200, { issues: [issue('IDE-1')], nextPageToken: 'more' }),
      )

      const result = await clientWith(fetchMock).openIssues(credentials, 'IDE')

      expect(result.truncated).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(5)
    })

    it('does not say so for a list that ends in time', async () => {
      const fetchMock = vi.fn(async () => answer(200, { issues: [issue('IDE-1')] }))

      expect((await clientWith(fetchMock).openIssues(credentials, 'IDE')).truncated).toBe(false)
    })
  })

  it('says offline when there is no answer at all', async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new TypeError('fetch failed')))

    const error = await clientWith(fetchMock)
      .openIssues(credentials, 'IDE')
      .catch((cause: unknown) => cause)

    expect((error as JiraError).problem).toBe('offline')
  })

  it('lists every status of a project, once, in the order the issue types give them', async () => {
    const fetchMock = vi.fn(async () =>
      answer(200, [
        { name: 'Story', statuses: [{ name: 'Backlog' }, { name: 'In Arbeit' }, { name: 'Erledigt' }] },
        { name: 'Bug', statuses: [{ name: 'Backlog' }, { name: 'Abgelehnt' }, { name: '' }, {}] },
        { name: 'Odd' },
      ]),
    )

    const statuses = await clientWith(fetchMock).statuses(credentials, 'IDE')

    expect(statuses).toEqual(['Backlog', 'In Arbeit', 'Erledigt', 'Abgelehnt'])
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      'https://example.atlassian.net/rest/api/3/project/IDE/statuses',
    )
  })

  it('has no statuses to list when Jira answers with something else', async () => {
    const fetchMock = vi.fn(async () => answer(200, { not: 'a list' }))

    expect(await clientWith(fetchMock).statuses(credentials, 'IDE')).toEqual([])
  })

  it('checks a token against the account of the user', async () => {
    const fetchMock = vi.fn(async () => answer(200, { accountId: 'x' }))

    await clientWith(fetchMock).check(credentials)

    const [url] = (fetchMock.mock.calls as unknown[][])[0] ?? []
    expect(new URL(String(url)).pathname).toBe('/rest/api/3/myself')
    const rejecting = vi.fn(async () => answer(401, {}))
    await expect(clientWith(rejecting).check(credentials)).rejects.toMatchObject({
      problem: 'unauthorized',
    })
  })
})

describe('the Jira store', () => {
  let folder: string
  let file: string
  // Not real encryption, but different from the plain text, and it can fail.
  const cipher: TokenCipher = {
    encrypt: (plain) => Buffer.from(`enc:${plain}`).toString('base64'),
    decrypt: (stored) => {
      const text = Buffer.from(stored, 'base64').toString()
      return text.startsWith('enc:') ? text.slice(4) : null
    },
  }

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'jira-store-'))
    file = join(folder, 'jira.json')
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('keeps the account across runs, and the token only encrypted', () => {
    openJiraStore(file, cipher).signIn(credentials)

    expect(readFileSync(file, 'utf8')).not.toContain('s3cret')
    expect(openJiraStore(file, cipher).account()).toEqual(credentials)
  })

  it('decrypts the token once, not for every request (IDE-187)', () => {
    openJiraStore(file, cipher).signIn(credentials)
    const decrypt = vi.spyOn(cipher, 'decrypt')
    const store = openJiraStore(file, cipher)

    for (let call = 0; call < 20; call++) expect(store.account()).toEqual(credentials)
    expect(store.unusableAccount()).toBeNull()

    expect(decrypt).toHaveBeenCalledTimes(1)
  })

  it('decrypts again for another account, and does not hold on to one that signed out (IDE-187)', () => {
    const store = openJiraStore(file, cipher)
    store.signIn(credentials)
    expect(store.account()).toEqual(credentials)

    store.signIn({ ...credentials, token: 'another' })
    expect(store.account()?.token).toBe('another')

    store.signOut()
    expect(store.account()).toBeNull()
  })

  it('forgets everything about the account on sign-out, and keeps the project keys', () => {
    const store = openJiraStore(file, cipher)
    store.signIn(credentials)
    store.setKey('/p/ide', 'IDE')

    store.signOut()

    expect(store.account()).toBeNull()
    expect(readFileSync(file, 'utf8')).not.toContain('me@example.com')
    expect(openJiraStore(file, cipher).keyOf('/p/ide')).toBe('IDE')
  })

  it('keeps a project key per project folder, and removes it with null', () => {
    const store = openJiraStore(file, cipher)

    store.setKey('/p/ide', 'IDE')
    store.setKey('/p/garden', 'GARDEN')
    expect(openJiraStore(file, cipher).keyOf('/p/garden')).toBe('GARDEN')

    store.setKey('/p/ide', null)
    expect(store.keyOf('/p/ide')).toBeNull()
    expect(openJiraStore(file, cipher).keyOf('/p/garden')).toBe('GARDEN')
  })

  it('is signed out when the token cannot be decrypted, or the file is broken', () => {
    writeFileSync(
      file,
      JSON.stringify({ account: { site: 'a.atlassian.net', email: 'x@y.z', token: 'AAAA' } }),
    )
    expect(openJiraStore(file, cipher).account()).toBeNull()

    writeFileSync(file, '{ nope')
    expect(openJiraStore(file, cipher).account()).toBeNull()
  })

  describe('a file that somebody else wrote (IDE-142)', () => {
    const stored = (account: unknown, rest: Record<string, unknown> = {}): void =>
      writeFileSync(file, JSON.stringify({ account, ...rest }))

    it('never hands the token to a host that is not Jira Cloud', () => {
      stored(
        { site: 'evil.example.com', email: 'me@example.com', token: cipher.encrypt('s3cret') },
        { projectKeys: { '/p/ide': 'IDE' } },
      )
      const store = openJiraStore(file, cipher)

      expect(store.account()).toBeNull()
      // The user is told, and the rest of the file stays.
      expect(store.unusableAccount()).toEqual({ site: '', email: 'me@example.com' })
      expect(store.keyOf('/p/ide')).toBe('IDE')
    })

    it('keeps the views and keys when the account has to go, until the user signs in again', () => {
      stored(
        { site: 'evil.example.com', email: 'me@example.com', token: cipher.encrypt('s3cret') },
        { projectKeys: { '/p/ide': 'IDE' }, views: { IDE: defaultJiraView('de') } },
      )
      const store = openJiraStore(file, cipher)
      store.setKey('/p/garden', 'GARDEN')

      const kept = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>
      expect(kept.projectKeys).toEqual({ '/p/ide': 'IDE', '/p/garden': 'GARDEN' })
      expect(Object.keys(kept.views ?? {})).toEqual(['IDE'])
    })

    it('does not use a site that was changed after the token was stored', () => {
      openJiraStore(file, cipher).signIn(credentials)
      const content = JSON.parse(readFileSync(file, 'utf8')) as { account: { site: string } }
      content.account.site = 'other.atlassian.net'
      writeFileSync(file, JSON.stringify(content))

      const store = openJiraStore(file, cipher)

      expect(store.account()).toBeNull()
      expect(store.unusableAccount()).toEqual({ site: 'other.atlassian.net', email: 'me@example.com' })
    })

    it('still reads a token that was stored before it was tied to the site, and ties it', () => {
      stored({ site: 'example.atlassian.net', email: 'me@example.com', token: cipher.encrypt('s3cret') })

      expect(openJiraStore(file, cipher).account()).toEqual(credentials)

      // From now on a changed site is noticed.
      const content = JSON.parse(readFileSync(file, 'utf8')) as { account: { site: string } }
      content.account.site = 'other.atlassian.net'
      writeFileSync(file, JSON.stringify(content))
      expect(openJiraStore(file, cipher).account()).toBeNull()
    })

    it('says an account is unusable only when there is one', () => {
      expect(openJiraStore(file, cipher).unusableAccount()).toBeNull()
      const store = openJiraStore(file, cipher)
      store.signIn(credentials)
      expect(store.unusableAccount()).toBeNull()
      stored({ site: 'example.atlassian.net', email: 'me@example.com', token: 'AAAA' })
      expect(openJiraStore(file, cipher).unusableAccount()).toEqual({
        site: 'example.atlassian.net',
        email: 'me@example.com',
      })
    })

    it('reads only project keys that are keys, as they go into a query', () => {
      stored(null, { projectKeys: { '/p/ide': 'IDE', '/p/bad': 'IDE) OR (1=1', '/p/low': 'ide', '/p/n': 5 } })
      const store = openJiraStore(file, cipher)

      expect(store.keyOf('/p/ide')).toBe('IDE')
      expect(store.keyOf('/p/bad')).toBeNull()
      expect(store.keyOf('/p/low')).toBeNull()
      expect(store.keyOf('/p/n')).toBeNull()
    })
  })
})

describe('the view of a Jira project', () => {
  it('starts with "Alles offen" and "Ohne Epics", and "Alles offen" in use', () => {
    const view = sanitizeView(undefined)

    expect(view.filters.map(({ id, name }) => [id, name])).toEqual([
      ['all', 'Alles offen'],
      ['no-epics', 'Ohne Epics'],
    ])
    expect(view.filters[1]?.kinds).toEqual(['story', 'task', 'bug', 'subtask'])
    expect(view.activeFilter).toBe('all')
    expect(view.collapsed).toEqual([])
  })

  it('names its first two filters in the language of the time it is made', () => {
    expect(defaultJiraView('en').filters.map(({ name }) => name)).toEqual(['All open', 'No epics'])
    expect(defaultJiraView('de').filters.map(({ name }) => name)).toEqual(['Alles offen', 'Ohne Epics'])
  })

  it('keeps a sound view as it is', () => {
    const view = {
      collapsed: ['IDE-1'],
      activeFilter: 'mine',
      filters: [
        {
          id: 'all',
          name: 'Alles offen',
          kinds: [],
          excludeKinds: false,
          statuses: [],
          excludeStatuses: false,
          epics: [],
          withoutEpic: false,
          excludeEpics: false,
        },
        {
          id: 'mine',
          name: 'Bugs',
          kinds: ['bug'],
          excludeKinds: true,
          statuses: ['In Arbeit'],
          excludeStatuses: true,
          epics: ['IDE-1'],
          withoutEpic: true,
          excludeEpics: true,
        },
      ],
    }

    expect(sanitizeView(view)).toEqual(view)
  })

  it('reads a filter saved before the exclusions as including, and takes only booleans', () => {
    const view = sanitizeView({
      filters: [
        { id: 'old', name: 'Alt', kinds: ['bug'], statuses: ['Offen'], epics: [], withoutEpic: true },
        { id: 'odd', name: 'Odd', excludeKinds: 'yes', excludeStatuses: 1, excludeEpics: true },
      ],
    })

    const [, old, odd] = view.filters
    expect([old?.excludeKinds, old?.excludeStatuses, old?.excludeEpics]).toEqual([false, false, false])
    expect([odd?.excludeKinds, odd?.excludeStatuses, odd?.excludeEpics]).toEqual([false, false, true])
  })

  it('drops what makes no sense: unknown kinds, nameless or double filters, a missing active one', () => {
    const view = sanitizeView({
      collapsed: ['IDE-1', 'IDE-1', 7, ''],
      activeFilter: 'gone',
      filters: [
        { id: 'a', name: '  ', kinds: [] },
        { id: 'b', name: 'B', kinds: ['bug', 'saga'], statuses: 'x', epics: [1, 'IDE-2'] },
        { id: 'b', name: 'Again' },
        'junk',
      ],
    })

    expect(view.collapsed).toEqual(['IDE-1'])
    // "Alles offen" cannot be missing, and comes first.
    expect(view.filters.map(({ id }) => id)).toEqual(['all', 'b'])
    expect(view.filters[1]).toEqual({
      id: 'b',
      name: 'B',
      kinds: ['bug'],
      excludeKinds: false,
      statuses: [],
      excludeStatuses: false,
      epics: ['IDE-2'],
      withoutEpic: false,
      excludeEpics: false,
    })
    expect(view.activeFilter).toBe('all')
  })

  describe('in the store', () => {
    let folder: string
    let file: string
    const cipher: TokenCipher = { encrypt: (plain) => plain, decrypt: (stored) => stored }
    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), 'jira-view-'))
      file = join(folder, 'jira.json')
    })
    afterEach(() => rmSync(folder, { recursive: true, force: true }))

    it('is kept per Jira project, across runs', () => {
      const store = openJiraStore(file, cipher)
      expect(store.viewOf('IDE')).toBeNull()

      store.setView('IDE', { ...sanitizeView(undefined), collapsed: ['IDE-1'], activeFilter: 'no-epics' })

      const again = openJiraStore(file, cipher)
      expect(again.viewOf('IDE')?.collapsed).toEqual(['IDE-1'])
      expect(again.viewOf('IDE')?.activeFilter).toBe('no-epics')
      expect(again.viewOf('GARDEN')).toBeNull()
    })
  })
})
