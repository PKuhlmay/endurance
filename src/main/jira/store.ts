import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'
import type { JiraView } from '../../shared/jira'
import type { JiraCredentials } from './client'
import { parseProjectKey, parseSite, sanitizeView } from './input'

/** Encrypts the token for the disk. Production uses Electron's safeStorage (the keychain). */
export interface TokenCipher {
  /** Returns text that is safe to put in a file. */
  encrypt(plain: string): string
  /** Null if the text cannot be decrypted (another user, another machine, a broken file). */
  decrypt(stored: string): string | null
}

interface StoredAccount {
  site: string
  email: string
  /** Encrypted. */
  token: string
}

interface Stored {
  account: StoredAccount | null
  /** The Jira project key, by project folder. */
  projectKeys: Record<string, string>
  /** Folded rows and filters, by Jira project key. */
  views: Record<string, JiraView>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function read(file: string): Stored {
  const empty: Stored = { account: null, projectKeys: {}, views: {} }
  if (!existsSync(file)) return empty
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return empty
  }
  if (!isRecord(content)) return empty
  const { account, projectKeys, views } = content
  return {
    views: isRecord(views)
      ? Object.fromEntries(Object.entries(views).map(([key, view]) => [key, sanitizeView(view)]))
      : {},
    account:
      isRecord(account) &&
      typeof account.site === 'string' &&
      typeof account.email === 'string' &&
      typeof account.token === 'string'
        ? { site: account.site, email: account.email, token: account.token }
        : null,
    // A key goes into a query and into an address, so only what `parseProjectKey` makes of a
    // key is taken. What the app saved always passes.
    projectKeys: isRecord(projectKeys)
      ? Object.fromEntries(
          Object.entries(projectKeys).filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === 'string' && parseProjectKey(entry[1]) === entry[1],
          ),
        )
      : {},
  }
}

/**
 * What is encrypted is the token together with the site it belongs to, so that a changed site in
 * the file is noticed: the blob alone would decrypt for any host (IDE-142).
 */
const bind = (site: string, token: string): string => JSON.stringify({ site, token })

/** The token and site of a decrypted blob; null for one from before they were tied together. */
function unbind(plain: string): { site: string; token: string } | null {
  try {
    const value: unknown = JSON.parse(plain)
    return isRecord(value) && typeof value.site === 'string' && typeof value.token === 'string'
      ? { site: value.site, token: value.token }
      : null
  } catch {
    return null
  }
}

/**
 * What Jira needs kept: the account, with the token encrypted, and the Jira project key of each
 * project. A file of its own next to the state, because it holds a secret.
 */
export function openJiraStore(file: string, cipher: TokenCipher) {
  const stored = read(file)
  const save = (): void => writeFileAtomically(file, `${JSON.stringify(stored, null, 2)}\n`)
  /**
   * What the keychain gave for the account that `stored.account` is now. Every request asks for
   * the account, and a keychain is slow to answer; a new account is a new object, so it is not
   * mistaken for this one. Only a good answer is kept: a keychain that was locked may be open
   * the next time.
   */
  let decrypted: { of: StoredAccount; credentials: JiraCredentials } | null = null

  return {
    /**
     * The account with its decrypted token; null if signed out, if the token is unreadable, or if
     * the file names a site that is not Jira Cloud or not the one the token was stored for.
     */
    account(): JiraCredentials | null {
      if (stored.account === null) return null
      if (decrypted?.of === stored.account) return decrypted.credentials
      const { site, email } = stored.account
      if (parseSite(site) !== site) return null
      const plain = cipher.decrypt(stored.account.token)
      if (plain === null) return null
      const bound = unbind(plain)
      if (bound !== null) {
        if (bound.site !== site) return null
        const credentials = { site, email, token: bound.token }
        decrypted = { of: stored.account, credentials }
        return credentials
      }
      // Stored by an older version: it goes on working, and is tied to its site from now on.
      try {
        stored.account = { site, email, token: cipher.encrypt(bind(site, plain)) }
        save()
      } catch (error) {
        console.error(error)
      }
      const credentials = { site, email, token: plain }
      decrypted = { of: stored.account, credentials }
      return credentials
    },
    /**
     * An account that is in the file and cannot be used, for the sign-in to say so: its e-mail,
     * and its site if that is a good one. Null if there is none, or it works.
     */
    unusableAccount(): { site: string; email: string } | null {
      if (stored.account === null || this.account() !== null) return null
      const { site, email } = stored.account
      return { site: parseSite(site) === site ? site : '', email }
    },
    signIn({ site, email, token }: JiraCredentials): void {
      stored.account = { site, email, token: cipher.encrypt(bind(site, token)) }
      save()
    },
    signOut(): void {
      stored.account = null
      // The token must not stay in memory for an account that is gone.
      decrypted = null
      save()
    },
    keyOf: (root: string): string | null => stored.projectKeys[root] ?? null,
    /** What was kept for a Jira project; null if nothing yet. */
    viewOf: (jiraKey: string): JiraView | null => stored.views[jiraKey] ?? null,
    setView(jiraKey: string, view: JiraView): void {
      stored.views = { ...stored.views, [jiraKey]: view }
      save()
    },
    setKey(root: string, key: string | null): void {
      const others = Object.entries(stored.projectKeys).filter(([each]) => each !== root)
      stored.projectKeys = Object.fromEntries(key === null ? others : [...others, [root, key]])
      save()
    },
  }
}

export type JiraStore = ReturnType<typeof openJiraStore>
