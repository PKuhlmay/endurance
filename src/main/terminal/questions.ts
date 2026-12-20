/** The questions before something with a running job or Claude session goes away. */
import type { MessageBoxOptions } from 'electron'
import { t } from '../i18n'

/** A running Claude session that is about to end. */
export interface ClaudeAtRisk {
  title: string
  /** Name of its project. */
  project: string
}

/** What would be lost. */
export interface OpenWork {
  /** The names of the jobs in the foreground of terminals. */
  jobs: readonly string[]
  claude: readonly ClaudeAtRisk[]
}

/**
 * What is about to end. Quitting and the update restart say, from outside, whether the next
 * start reopens the projects of this run (the setting "restoreOnStart"), since only then do
 * their Claude sessions come back (IDE-194); this file knows nothing of that state.
 */
export type Closing =
  | { what: 'terminal' }
  | { what: 'session' }
  | { what: 'project'; name: string }
  | { what: 'quit'; restoresOnStart: boolean }
  | { what: 'reload' }
  /** The restart that installs an update (IDE-188). */
  | { what: 'update'; restoresOnStart: boolean }

/** The answer "go ahead"; every other one keeps things as they are. */
export const proceedResponse = 1

/** The question and the button that goes ahead, written when the dialog is built. */
function wordingOf(closing: Closing): { message: string; proceed: string } {
  switch (closing.what) {
    case 'terminal':
      return { message: t('terminal.main.question.terminal'), proceed: t('common.close') }
    case 'session':
      return { message: t('terminal.main.question.session'), proceed: t('common.close') }
    case 'project':
      return {
        message: t('terminal.main.question.project', { name: closing.name }),
        proceed: t('common.close'),
      }
    case 'quit':
      return { message: t('terminal.main.question.quit'), proceed: t('terminal.main.proceed.quit') }
    case 'reload':
      return {
        message: t('terminal.main.question.reload'),
        proceed: t('terminal.main.proceed.reload'),
      }
    case 'update':
      return {
        message: t('terminal.main.question.update'),
        proceed: t('terminal.main.proceed.restart'),
      }
  }
}

function describeJobs(jobs: readonly string[]): string {
  const names = jobs.map((job) => t('terminal.main.jobName', { job })).join(', ')
  return t('terminal.main.jobs', { count: jobs.length, names })
}

/**
 * One text for all sessions. Where the question is about more than one project, each name
 * says which one it belongs to: sessions of two projects can be called the same.
 */
function describeSessions(closing: Closing, sessions: readonly ClaudeAtRisk[]): string {
  const everywhere =
    closing.what === 'quit' || closing.what === 'reload' || closing.what === 'update'
  const names = sessions
    .map(({ title, project }) =>
      everywhere
        ? t('terminal.main.sessionNameIn', { title, project })
        : t('terminal.main.sessionName', { title }),
    )
    .join(', ')
  const values = { count: sessions.length, names }
  // What becomes of them differs, so the question says it (IDE-191).
  switch (closing.what) {
    case 'session':
      return t('terminal.main.sessionRuns', { names })
    case 'project':
      return t('terminal.main.sessionsForgotten', values)
    case 'reload':
      // The main process keeps the sessions of this run, whatever the setting says.
      return t('terminal.main.sessionsReload', values)
    case 'quit':
    case 'update':
      return t(
        closing.restoresOnStart ? 'terminal.main.sessions' : 'terminal.main.sessionsNotRestored',
        values,
      )
    default:
      return t('terminal.main.sessions', values)
  }
}

/** The question before a page opens that lies outside of every project and terminal folder. */
export function htmlLinkQuestion(path: string): MessageBoxOptions {
  return {
    type: 'question',
    message: t('terminal.main.question.html'),
    detail: t('terminal.main.htmlDetail', { path }),
    buttons: [t('common.cancel'), t('terminal.main.proceed.html')],
    defaultId: 0,
    cancelId: 0,
  }
}

export const hasOpenWork = ({ jobs, claude }: OpenWork): boolean =>
  jobs.length > 0 || claude.length > 0

export function closeQuestion(closing: Closing, { jobs, claude }: OpenWork): MessageBoxOptions {
  const { message, proceed } = wordingOf(closing)
  return {
    type: 'warning',
    message,
    detail: [
      ...(jobs.length > 0 ? [describeJobs(jobs)] : []),
      ...(claude.length > 0 ? [describeSessions(closing, claude)] : []),
    ].join('\n\n'),
    buttons: [t('common.cancel'), proceed],
    defaultId: 0,
    cancelId: 0,
  }
}
