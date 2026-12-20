/** The questions before something with a running job or Claude session goes away. */
import type { MessageBoxOptions } from 'electron'
import type { CloseAnswer } from '../../shared/terminal'
import { t } from '../i18n'

/** A running Claude session that is about to end. */
export interface ClaudeAtRisk {
  title: string
  /** Name of its project. */
  project: string
}

/** Files with text that is not saved, of one project. */
export interface UnsavedAtRisk {
  /** Name of the project. */
  project: string
  /** The file names. */
  files: readonly string[]
}

/** What would be lost. */
export interface OpenWork {
  /** The names of the jobs in the foreground of terminals. */
  jobs: readonly string[]
  claude: readonly ClaudeAtRisk[]
  /** The names of the projects with a push, pull or commit under way (IDE-192). */
  git?: readonly string[]
  /** Unsaved text, as far as the question is about the projects that it names (IDE-192). */
  unsaved?: readonly UnsavedAtRisk[]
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

/**
 * "Alle speichern und …": the third button, only in a question that has unsaved text. The
 * second one then goes ahead without saving.
 */
export const saveResponse = 2

export const closeAnswerOf = (response: number): CloseAnswer =>
  response === proceedResponse ? 'close' : response === saveResponse ? 'save' : 'cancel'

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

export const hasOpenWork = ({ jobs, claude, git = [], unsaved = [] }: OpenWork): boolean =>
  jobs.length > 0 || claude.length > 0 || git.length > 0 || unsaved.length > 0

/** A native dialog grows with its text: so many files are named, the others are counted. */
const namedFiles = 10

/** The files, with their project where the question is about more than one. */
function describeUnsaved(closing: Closing, unsaved: readonly UnsavedAtRisk[]): string {
  const everywhere = closing.what === 'quit'
  const all = unsaved.flatMap(({ project, files }) => files.map((file) => ({ file, project })))
  const named = all
    .slice(0, namedFiles)
    .map(({ file, project }) =>
      everywhere
        ? t('terminal.main.unsavedNameIn', { file, project })
        : t('terminal.main.unsavedName', { file }),
    )
    .join(', ')
  const more = all.length - namedFiles
  const names = more > 0 ? t('terminal.main.unsavedMore', { names: named, more }) : named
  return t('terminal.main.unsaved', { count: all.length, names })
}

const describeGit = (projects: readonly string[]): string =>
  t('terminal.main.git', {
    count: projects.length,
    names: projects.map((name) => t('terminal.main.projectName', { name })).join(', '),
  })

/**
 * The one question for a project, the window or quitting (IDE-192). With unsaved text it has a
 * third button: the second goes ahead without saving, "Alle speichern und …" saves first. Only
 * a project and quitting have unsaved text in them; for the others it is not asked.
 */
export function closeQuestion(closing: Closing, work: OpenWork): MessageBoxOptions {
  const { jobs, claude, git = [], unsaved = [] } = work
  const { message, proceed } = wordingOf(closing)
  const withUnsaved = unsaved.length > 0 && (closing.what === 'project' || closing.what === 'quit')
  const buttons = withUnsaved
    ? closing.what === 'project'
      ? [
          t('common.cancel'),
          t('terminal.main.proceed.discardClose'),
          t('terminal.main.proceed.saveClose'),
        ]
      : [
          t('common.cancel'),
          t('terminal.main.proceed.discardQuit'),
          t('terminal.main.proceed.saveQuit'),
        ]
    : [t('common.cancel'), proceed]
  return {
    type: 'warning',
    message,
    detail: [
      ...(withUnsaved ? [describeUnsaved(closing, unsaved)] : []),
      ...(jobs.length > 0 ? [describeJobs(jobs)] : []),
      ...(claude.length > 0 ? [describeSessions(closing, claude)] : []),
      ...(git.length > 0 ? [describeGit(git)] : []),
    ].join('\n\n'),
    buttons,
    defaultId: 0,
    cancelId: 0,
  }
}
