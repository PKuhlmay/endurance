import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'
import type { JiraView } from '../../shared/jira'
import type { JiraCredentials } from './client'
import { sanitizeView } from './input'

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
    projectKeys: isRecord(projectKeys)
      ? Object.fromEntries(
          Object.entries(projectKeys).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : {},
  }
}

/**
 * What Jira needs kept: the account, with the token encrypted, and the Jira project key of each
 * project. A file of its own next to the state, because it holds a secret.
 */
export function openJiraStore(file: string, cipher: TokenCipher) {
  const stored = read(file)
  const save = (): void => writeFileAtomically(file, `${JSON.stringify(stored, null, 2)}\n`)

  return {
    /** The account with its decrypted token; null if signed out or if the token is unreadable. */
    account(): JiraCredentials | null {
      if (stored.account === null) return null
      const token = cipher.decrypt(stored.account.token)
      return token === null ? null : { site: stored.account.site, email: stored.account.email, token }
    },
    signIn({ site, email, token }: JiraCredentials): void {
      stored.account = { site, email, token: cipher.encrypt(token) }
      save()
    },
    signOut(): void {
      stored.account = null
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
