/**
 * The macOS notification for a session that starts to wait where the user does not see it: in a
 * project that is not in front, or while the app is not in the foreground. A click leads into
 * the session.
 */
import type { Notification } from 'electron'
import { claudeChannels, type ClaudeSessionLocation } from '../../shared/claude'
import type {
  ClaudeStatus,
  ClaudeStatusChange,
  ClaudeWaitingReason,
} from '../../shared/claude-status'
import type { MainContext } from '../domain'
import { t } from '../i18n'
import type { ClaudeStatusSource } from './status/store'

export interface NotificationContent {
  title: string
  body: string
}

/** What is used of an Electron notification. */
export type SessionNotification = Pick<Notification, 'on' | 'show' | 'close'>

/** Null if there is nothing to show a notification with. */
export type CreateNotification = (content: NotificationContent) => SessionNotification | null

declare global {
  // Set by an end-to-end test, in the main process of the app under test.
  var testNotification: CreateNotification | undefined
}

/**
 * A hidden test run never gets a notification of macOS, only what its test puts in place. Even
 * creating one would make macOS ask the user whether the app may notify. Replacing the class is
 * not possible: `electron.Notification` cannot be assigned to.
 */
export const notificationFactory = (
  hiddenTestRun: boolean,
  native: CreateNotification,
): CreateNotification =>
  hiddenTestRun ? (content) => globalThis.testNotification?.(content) ?? null : native

export interface SessionNotificationOptions {
  status: Pick<ClaudeStatusSource, 'get' | 'onChange'>
  /** The name of a session, undefined once it is gone. */
  titleOf: (sessionId: string) => string | undefined
  create: CreateNotification
  /** Brings the app in front of the other apps. */
  activateApp: () => void
}

/** The reason as the UI says it; written when a notification is made, in the active language. */
function reasonText(reason: ClaudeWaitingReason): string {
  switch (reason) {
    case 'permission':
      return t('claude.reason.permission')
    case 'question':
      return t('claude.reason.question')
    case 'plan':
      return t('claude.reason.plan')
    case 'auth':
      return t('claude.reason.auth')
  }
}

/** What the notification says, or null for a status that has none. */
function bodyOf({ phase, waitingReason }: ClaudeStatus): string | null {
  if (phase === 'done') return t('claude.main.notification.done')
  if (phase === 'error') return t('claude.main.notification.error')
  if (phase === 'waiting' && waitingReason !== null) {
    return t('claude.main.notification.body', { reason: reasonText(waitingReason) })
  }
  return null
}

// A project's id has 16 characters.
const isFrontProject = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= 100)

export function registerSessionNotifications(
  { ipc, send, projects, window }: MainContext,
  { status, titleOf, create, activateApp }: SessionNotificationOptions,
): { dispose(): void } {
  /**
   * The notifications that can still be clicked, by session. Held here on purpose: Electron
   * keeps no reference of its own, and one that has been garbage collected hears no click.
   */
  const open = new Map<string, SessionNotification>()
  /** As the UI says. Only it knows which project the user sees. */
  let frontProject: string | null = null

  ipc.on(claudeChannels.reportFrontProject, [isFrontProject], (projectId) => {
    frontProject = projectId
  })

  function withdraw(sessionId: string): void {
    const notification = open.get(sessionId)
    if (!notification) return
    open.delete(sessionId)
    notification.close()
  }

  /** To the front with the window, and into the session if there still is one. */
  function reveal(sessionId: string): void {
    const target = window()
    if (!target) return
    if (target.isMinimized()) target.restore()
    target.show()
    target.focus()
    activateApp()
    const session = status.get(sessionId)
    if (!session) return
    const location: ClaudeSessionLocation = { sessionId, projectId: session.projectId }
    send(claudeChannels.revealRequested, location)
  }

  function notify({ sessionId, projectId, current }: ClaudeStatusChange): void {
    const target = window()
    // Without a window the app is on its way out, and a click would have nowhere to go.
    if (!target || (target.isFocused() && frontProject === projectId)) return
    const title = titleOf(sessionId)
    const project = projects.list().find((each) => each.id === projectId)
    if (title === undefined || !project) return
    const body = bodyOf(current)
    if (body === null) return
    const notification = create({
      title: t('claude.main.notification.title', { title, project: project.name }),
      body,
    })
    if (!notification) return

    open.set(sessionId, notification)
    const forget = (): void => {
      if (open.get(sessionId) === notification) open.delete(sessionId)
    }
    notification.on('click', () => {
      forget()
      reveal(sessionId)
    })
    notification.on('close', forget)
    // macOS may refuse, for example if the user has not allowed notifications.
    notification.on('failed', (_event, error) => {
      forget()
      console.error(`macOS did not show a notification: ${error}`)
    })
    notification.show()
  }

  const unsubscribe = status.onChange((change) => {
    // Another reason, or the kind of an error, alone is nothing new.
    if (change.previous.phase === change.current.phase) return
    // Also when the session goes on, ends or goes: whatever was shown is outdated then.
    withdraw(change.sessionId)
    notify(change)
  })

  return {
    dispose() {
      unsubscribe()
      for (const sessionId of [...open.keys()]) withdraw(sessionId)
    },
  }
}
