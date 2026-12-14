/** The questions before something with a running job or Claude session goes away. */
import type { MessageBoxOptions } from 'electron'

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

export type Closing =
  | { what: 'terminal' }
  | { what: 'session' }
  | { what: 'project'; name: string }
  | { what: 'quit' }
  | { what: 'reload' }
  /** The restart that installs an update (IDE-188). */
  | { what: 'update' }

/** The answer "go ahead"; every other one keeps things as they are. */
export const proceedResponse = 1

const wording: Record<Closing['what'], { message: (name: string) => string; proceed: string }> = {
  terminal: { message: () => 'Terminal schließen?', proceed: 'Schließen' },
  session: { message: () => 'Claude-Sitzung schließen?', proceed: 'Schließen' },
  project: { message: (name) => `„${name}“ schließen?`, proceed: 'Schließen' },
  quit: { message: () => 'Endurance beenden?', proceed: 'Beenden' },
  reload: { message: () => 'Fenster neu laden?', proceed: 'Neu laden' },
  update: { message: () => 'Endurance für das Update neu starten?', proceed: 'Neu starten' },
}

function describeJobs(jobs: readonly string[]): string {
  const names = jobs.map((job) => `„${job}“`).join(', ')
  return jobs.length === 1
    ? `Im Terminal läuft noch ${names}. Der Prozess wird dabei beendet.`
    : `In ${jobs.length} Terminals laufen noch Prozesse: ${names}. Sie werden dabei beendet.`
}

/**
 * One text for all sessions. Where the question is about more than one project, each name
 * says which one it belongs to: sessions of two projects can be called the same.
 */
function describeSessions(closing: Closing, sessions: readonly ClaudeAtRisk[]): string {
  const everywhere =
    closing.what === 'quit' || closing.what === 'reload' || closing.what === 'update'
  const names = sessions
    .map(({ title, project }) => (everywhere ? `„${title}“ (${project})` : `„${title}“`))
    .join(', ')
  if (closing.what === 'session') return `${names} läuft noch. Claude wird dabei beendet.`
  return sessions.length === 1
    ? `Die Claude-Sitzung ${names} läuft noch. Sie wird dabei beendet.`
    : `${sessions.length} Claude-Sitzungen laufen noch: ${names}. Sie werden dabei beendet.`
}

export const hasOpenWork = ({ jobs, claude }: OpenWork): boolean =>
  jobs.length > 0 || claude.length > 0

export function closeQuestion(closing: Closing, { jobs, claude }: OpenWork): MessageBoxOptions {
  const { message, proceed } = wording[closing.what]
  return {
    type: 'warning',
    message: message(closing.what === 'project' ? closing.name : ''),
    detail: [
      ...(jobs.length > 0 ? [describeJobs(jobs)] : []),
      ...(claude.length > 0 ? [describeSessions(closing, claude)] : []),
    ].join('\n\n'),
    buttons: ['Abbrechen', proceed],
    defaultId: 0,
    cancelId: 0,
  }
}
