/**
 * What happens to a copy when its session closes. It stays unless the user says otherwise in a
 * native dialog, whose default is to keep it. Nothing is asked while something else uses the
 * copy. In doubt it stays.
 */
import type { MessageBoxOptions } from 'electron'
import { join } from 'node:path'
import { copiesFolderOf, copyNameProblem, type RemovedCopy } from '../../shared/claude'
import type { Project } from '../../shared/projects'
import { isAtOrBelowPath } from '../../shared/files'
import type { Env } from '../environment/shell-env'
import type { ClaudeSessionRecord } from './records'
import { checkCopy, readCopy, removeCopy, type Copy, type CopyCheck, type CopyLosses } from './worktree'

export interface CopyRemovalActions {
  /** Asks the user. True means: remove, which is the second button. */
  confirm(question: MessageBoxOptions): Promise<boolean>
  /** Moves a folder to the Trash. */
  trash(path: string): Promise<void>
}

export interface CopyRemovalOptions extends CopyRemovalActions {
  environment: () => Promise<Readonly<Env>>
  /** The open projects. */
  projects: () => Project[]
  /** The sessions of all projects. */
  sessions: () => ClaudeSessionRecord[]
  /** Resolves once the claude of the session has ended, which may still be saving. */
  ended: (sessionId: string) => Promise<void>
  notify: (projectId: string, message: string) => void
  /** How long claude is waited for. */
  endTimeoutMs?: number
}

/** Longer than claude gets between the hangup and being killed. */
const defaultEndTimeoutMs = 15_000

type Removable = Extract<CopyCheck, { kind: 'removable' }>

const listed = 5

const lossTexts: [keyof CopyLosses, string][] = [
  ['changed', 'Nicht committete Änderungen'],
  ['untracked', 'Neue Dateien, die Git noch nicht kennt'],
  ['ignored', 'Von Git ignoriert, zum Beispiel .env oder Notizen'],
  ['unwatched', 'Von Git nicht beobachtet, Änderungen darin sind nicht sichtbar'],
]

function lossLines(losses: CopyLosses): string[] {
  return lossTexts.flatMap(([kind, text]) => {
    const paths = losses[kind]
    if (paths.length === 0) return []
    const more = paths.length > listed ? ` und ${paths.length - listed} weitere` : ''
    return [`${text} (${paths.length}): ${paths.slice(0, listed).join(', ')}${more}`]
  })
}

function branchLine({ branch, mergedInto }: Removable): string[] {
  if (branch === null) return []
  return [
    mergedInto === null
      ? `Der Zweig ${branch} bleibt: Er hat Commits, die nicht im Zweig des Projektordners sind, ` +
        'oder das lässt sich nicht sicher sagen.'
      : `Der Zweig ${branch} wird gelöscht: Alle seine Commits sind in ${mergedInto}.`,
  ]
}

export function removalQuestion(copy: Copy, check: Removable): MessageBoxOptions {
  const losses = lossLines(check.losses)
  const content =
    losses.length === 0
      ? ['In ihr ist nichts, was in keinem Commit steht.']
      : ['Achtung, in ihr liegt, was in keinem Commit steht:', ...losses]
  return {
    type: 'warning',
    message: `Kopie „${copy.name}“ auch entfernen?`,
    detail: [
      copy.folder,
      content.join('\n'),
      ...branchLine(check),
      'Beim Entfernen kommt der Ordner in den Papierkorb.',
    ].join('\n\n'),
    buttons: [
      'Kopie behalten',
      losses.length === 0 ? 'Kopie entfernen' : 'Mit diesen Dateien entfernen',
    ],
    defaultId: 0,
    cancelId: 0,
  }
}

export function createCopyRemoval({
  confirm,
  trash,
  environment,
  projects,
  sessions,
  ended,
  notify,
  endTimeoutMs = defaultEndTimeoutMs,
}: CopyRemovalOptions) {
  /** The copies that are being dealt with, so that no two questions are about one. */
  const busy = new Set<string>()

  /** Why somebody still needs the folder, or null. */
  function userOf(folder: string): string | null {
    // Also a folder below it: an editor there can hold unsaved text, a terminal can run.
    if (projects().some((project) => isAtOrBelowPath(project.root, folder))) {
      return 'Sie ist noch als Projekt-Tab offen.'
    }
    const other = sessions().find((session) => isAtOrBelowPath(session.folder, folder))
    return other ? `„${other.title}“ arbeitet noch darin.` : null
  }

  async function endsInTime(sessionId: string): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), endTimeoutMs)
    })
    try {
      return await Promise.race([ended(sessionId).then(() => true), late])
    } finally {
      clearTimeout(timer)
    }
  }

  async function offer(session: ClaudeSessionRecord, copy: Copy): Promise<void> {
    const keep = (reason: string): void =>
      notify(
        session.projectId,
        `Die Kopie „${copy.name}“ bleibt: ${reason}\nSie liegt unter ${copy.folder}.`,
      )

    const early = userOf(copy.folder)
    if (early !== null) return keep(early)
    if (!(await endsInTime(session.id))) return keep('Claude hat sich noch nicht beendet.')

    const outcome = await askAndRemove(copy)
    if (outcome.kind === 'kept') keep(outcome.reason)
    else if (outcome.kind === 'removed' && outcome.problem !== null) {
      notify(session.projectId, outcome.problem)
    }
  }

  type Outcome =
    | { kind: 'declined' }
    | { kind: 'kept'; reason: string }
    | { kind: 'removed'; problem: string | null }

  /**
   * The question and, on a yes, the removal: the checks, the dialog, and all checks again after
   * the answer, which may come much later. Nothing is done unless the copy is as described.
   */
  async function askAndRemove(copy: Copy): Promise<Outcome> {
    const env = await environment()
    const check = await checkCopy(copy, env)
    if (check.kind === 'blocked') return { kind: 'kept', reason: check.reason }
    if (!(await confirm(removalQuestion(copy, check)))) return { kind: 'declined' }

    const user = userOf(copy.folder)
    if (user !== null) return { kind: 'kept', reason: user }
    const now = await readCopy(copy.folder)
    const again = now ? await checkCopy(now, env) : null
    const unchanged =
      now?.adminDir === copy.adminDir && JSON.stringify(again) === JSON.stringify(check)
    if (!now || !unchanged) {
      return { kind: 'kept', reason: 'In ihr hat sich geändert, was die Frage beschrieben hat.' }
    }
    // Once more: reading its state takes a while.
    const late = userOf(copy.folder)
    if (late !== null) return { kind: 'kept', reason: late }

    const problem = await removeCopy(now, check.mergedInto === null ? null : check.branch, env, trash)
    return { kind: 'removed', problem }
  }

  return {
    /**
     * The user asked in the window of worktrees to remove the copy called `name`, with the same
     * checks and the same question as after a session. The page names no folder: it is worked
     * out from the name, where Endurance puts its copies, and only taken if `readCopy` says
     * that Endurance made it from this project's repository.
     */
    async removeOnRequest(projectId: string, name: string): Promise<RemovedCopy> {
      const project = projects().find((each) => each.id === projectId)
      if (!project) throw new Error(`Project is not open: ${projectId}`)
      const problem = copyNameProblem(name)
      if (problem !== null) return { status: 'refused', message: problem }
      let claimed: string | undefined
      try {
        // The project may itself be a copy, whose repository is the one that all of them share.
        const repository = (await readCopy(project.root))?.repository ?? project.root
        const folder = join(copiesFolderOf(repository), name)
        const copy = await readCopy(folder)
        if (!copy || copy.repository !== repository) {
          return {
            status: 'refused',
            message: `Zu diesem Projekt gibt es keine Kopie „${name}“, die Endurance angelegt hat.`,
          }
        }
        if (busy.has(copy.folder)) {
          return { status: 'refused', message: 'Zu dieser Kopie läuft schon eine Frage.' }
        }
        claimed = copy.folder
        busy.add(claimed)
        const early = userOf(copy.folder)
        if (early !== null) return { status: 'refused', message: early }
        const outcome = await askAndRemove(copy)
        if (outcome.kind === 'declined') return { status: 'kept' }
        if (outcome.kind === 'kept') return { status: 'refused', message: outcome.reason }
        return { status: 'removed', notice: outcome.problem }
      } catch (error) {
        console.error(error)
        return { status: 'refused', message: `Die Kopie „${name}“ bleibt.` }
      } finally {
        if (claimed !== undefined) busy.delete(claimed)
      }
    },

    /** After a session has closed and is forgotten. Never rejects. */
    async sessionClosed(session: ClaudeSessionRecord): Promise<void> {
      const project = projects().find((each) => each.id === session.projectId)
      // A session in the project folder has no copy of its own, also in the tab of a copy.
      if (!project || session.folder === project.root) return
      let folder: string | undefined
      try {
        const copy = await readCopy(session.folder)
        // Not a copy that Endurance made from this project: not its to remove.
        if (!copy || copy.repository !== project.root || busy.has(copy.folder)) return
        folder = copy.folder
        busy.add(folder)
        await offer(session, copy)
      } catch (error) {
        console.error(error)
        notify(session.projectId, `Die Kopie unter ${session.folder} bleibt.`)
      } finally {
        if (folder !== undefined) busy.delete(folder)
      }
    },
  }
}
