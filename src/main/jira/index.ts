import { app, safeStorage, shell } from 'electron'
import { mainLocale } from '../i18n'
import { currentPlatform } from '../platform'
import { tokenStoreProblem } from './token-store'
import { join } from 'node:path'
import { message, type LocalizedText } from '../../shared/i18n'
import {
  defaultJiraView,
  jiraChannels,
  type JiraIssuesResult,
  type JiraSignInResult,
  type JiraStatus,
  type JiraView,
} from '../../shared/jira'
import type { RegisterDomain } from '../domain'
import { isHiddenTestRun } from '../window/test-run'
import {
  createJiraClient,
  JiraError,
  type JiraCredentials,
  type RequestProblem,
} from './client'
import { parseProjectKey, parseSite, sanitizeView } from './input'
import { openJiraStore, type TokenCipher } from './store'

const isString = (value: unknown): value is string => typeof value === 'string'
/** Anything goes through; `sanitizeView` cleans it. */
const isUnknown = (value: unknown): value is unknown => value !== undefined
const isStringOrNull =(value: unknown): value is string | null => value === null || isString(value)

const messages: Record<RequestProblem, LocalizedText> = {
  unauthorized: message('jira.main.unauthorized'),
  'not-found': message('jira.main.notFound'),
  offline: message('jira.main.offline'),
  'rate-limited': message('jira.main.rateLimited'),
  failed: message('jira.main.failed'),
}

const status = (account: JiraCredentials | null): JiraStatus =>
  account === null
    ? { signedIn: false }
    : { signedIn: true, site: account.site, email: account.email }

/** The token goes to the disk encrypted by the system's keychain or secret store, via Electron's safeStorage. */
const keychainCipher: TokenCipher = {
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt(stored) {
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'))
    } catch {
      return null
    }
  },
}

/**
 * A test run must neither ask the keychain for access nor reach the real Jira: it keeps the
 * token as plain base64 in its own data folder and asks the server named in
 * `ENDURANCE_JIRA_BASE_URL`. Only the hidden test run takes this path, see `isHiddenTestRun`.
 */
const testCipher: TokenCipher = {
  encrypt: (plain) => Buffer.from(plain).toString('base64'),
  decrypt: (stored) => Buffer.from(stored, 'base64').toString(),
}

/** Sign-in to Jira Cloud with an API token, and the open tickets of a project. Read only. */
export const registerJiraIpc: RegisterDomain = ({ ipc, projects }) => {
  const testRun = isHiddenTestRun(app, process.env)
  const baseOfTest = process.env.ENDURANCE_JIRA_BASE_URL
  const client = createJiraClient(fetch, (site) =>
    testRun && baseOfTest ? baseOfTest : `https://${site}`,
  )
  // Opened on first use: the keychain is not ready before the app is.
  let opened: ReturnType<typeof openJiraStore> | undefined
  const store = (): ReturnType<typeof openJiraStore> =>
    (opened ??= openJiraStore(
      join(app.getPath('userData'), 'jira.json'),
      testRun ? testCipher : keychainCipher,
    ))

  const rootOf = (projectId: string): string | null =>
    projects.list().find((project) => project.id === projectId)?.root ?? null

  ipc.handle(jiraChannels.status, [], (): JiraStatus => {
    const account = store().account()
    const again = account === null ? store().unusableAccount() : null
    return again === null ? status(account) : { signedIn: false, again }
  })

  ipc.handle(
    jiraChannels.signIn,
    [isString, isString, isString],
    async (siteText, emailText, tokenText): Promise<JiraSignInResult> => {
      const site = parseSite(siteText)
      const email = emailText.trim()
      const token = tokenText.trim()
      if (site === null) {
        return { ok: false, message: message('jira.main.siteInvalid') }
      }
      if (!email.includes('@')) return { ok: false, message: message('jira.main.emailMissing') }
      if (token === '') return { ok: false, message: message('jira.main.tokenMissing') }
      const platform = currentPlatform()
      const storeProblem = testRun
        ? null
        : tokenStoreProblem(
            platform,
            safeStorage.isEncryptionAvailable(),
            platform === 'linux' ? safeStorage.getSelectedStorageBackend() : null,
          )
      if (storeProblem !== null) return { ok: false, message: storeProblem }
      const credentials = { site, email, token }
      try {
        await client.check(credentials)
      } catch (error) {
        const problem = error instanceof JiraError ? error.problem : 'failed'
        // The check asks for the account itself: "not found" there means the address is wrong.
        return {
          ok: false,
          message:
            problem === 'not-found'
              ? message('jira.main.siteNoJira', { site })
              : messages[problem],
        }
      }
      store().signIn(credentials)
      return { ok: true, status: status(credentials) }
    },
  )

  ipc.handle(jiraChannels.signOut, [], () => {
    store().signOut()
    return status(null)
  })

  ipc.handle(jiraChannels.projectKey, [isString], (projectId) => {
    const root = rootOf(projectId)
    return root === null ? null : store().keyOf(root)
  })

  ipc.handle(jiraChannels.setProjectKey, [isString, isStringOrNull], (projectId, text) => {
    const root = rootOf(projectId)
    if (root === null) return null
    if (text === null || text.trim() === '') store().setKey(root, null)
    else {
      const key = parseProjectKey(text)
      if (key !== null) store().setKey(root, key)
    }
    return store().keyOf(root)
  })

  ipc.handle(jiraChannels.issues, [isString], async (projectId): Promise<JiraIssuesResult> => {
    const account = store().account()
    if (account === null) {
      return { ok: false, problem: 'not-signed-in', message: message('jira.main.notSignedIn') }
    }
    const root = rootOf(projectId)
    const key = root === null ? null : store().keyOf(root)
    if (key === null) {
      return {
        ok: false,
        problem: 'no-project-key',
        message: message('jira.main.noProjectKey'),
      }
    }
    try {
      return { ok: true, ...(await client.openIssues(account, key)) }
    } catch (error) {
      const problem = error instanceof JiraError ? error.problem : 'failed'
      return {
        ok: false,
        problem,
        message:
          problem === 'not-found'
            ? message('jira.main.notFoundKey', { key })
            : messages[problem],
      }
    }
  })

  ipc.handle(jiraChannels.statuses, [isString], async (projectId): Promise<string[]> => {
    const account = store().account()
    const root = rootOf(projectId)
    const key = root === null ? null : store().keyOf(root)
    if (account === null || key === null) return []
    try {
      return await client.statuses(account, key)
    } catch {
      // The filter dialog falls back to the statuses of the tickets it has.
      return []
    }
  })

  // Folded rows and filters belong to the Jira project, not to the project folder.
  ipc.handle(jiraChannels.view, [isString], (projectId): JiraView => {
    const root = rootOf(projectId)
    const key = root === null ? null : store().keyOf(root)
    return (key === null ? null : store().viewOf(key)) ?? defaultJiraView(mainLocale())
  })

  ipc.handle(jiraChannels.setView, [isString, isUnknown], (projectId, value): JiraView => {
    const view = sanitizeView(value)
    const root = rootOf(projectId)
    const key = root === null ? null : store().keyOf(root)
    if (key !== null) store().setView(key, view)
    return view
  })

  ipc.handle(jiraChannels.openIssue, [isString, isString], async (projectId, key) => {
    const account = store().account()
    if (account === null || rootOf(projectId) === null) return
    // Only a ticket key goes into the address; the host is the one the user signed in to.
    if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return
    if (testRun) return
    await shell.openExternal(`https://${account.site}/browse/${key}`)
  })
}
