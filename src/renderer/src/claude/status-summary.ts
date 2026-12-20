/** What the UI shows of the status of the sessions: per session, per project and in total. */
import type { CopyInfo } from '../../../shared/claude'
import type { ClaudePhase } from '../../../shared/claude-status'
import { locale, t } from '../i18n'
import type { ClaudeTab } from '../stores/claude'
import { claudeStatusText } from './status-text'

type SessionState = Pick<ClaudeTab, 'status' | 'activity'> & Partial<Pick<ClaudeTab, 'unseen'>>

/** Every phase has a mark of its own, except `starting`, where there is nothing to tell yet. */
export type SessionMark = Exclude<ClaudePhase, 'starting'>

export function sessionMark({ status, activity }: SessionState): SessionMark | null {
  // The process has the last word: its end can arrive before the last change of the status.
  if (status === 'failed') return 'error'
  if (status === 'exited') return 'ended'
  return activity.phase === 'starting' ? null : activity.phase
}

/** Whether claude runs in the session. The tab of one that is over stays, but counts no more. */
const isRunning = ({ status, activity }: SessionState): boolean =>
  (status === 'starting' || status === 'running') && activity.phase !== 'ended'

/** `done` and `error` only until somebody has looked at the session (IDE-191). */
export type ProjectIndicator = 'working' | 'waiting' | 'done' | 'error'

/** Getters, so that the words follow the language when they are read. */
export const projectIndicatorText: Readonly<Record<ProjectIndicator, string>> = {
  get working() {
    return t('claude.indicator.working')
  },
  get waiting() {
    return t('claude.indicator.waiting')
  },
  get done() {
    return t('claude.indicator.done')
  },
  get error() {
    return t('claude.indicator.error')
  },
}

/**
 * One word for all sessions of a project: a waiting one matters most, then a failed one that
 * nobody has seen. A working one stays above a finished one, as it was before `done` was shown.
 */
export function projectIndicator(tabs: readonly SessionState[]): ProjectIndicator | null {
  const running = tabs.filter(isRunning)
  const phases = new Set(running.map(({ activity }) => activity.phase))
  if (phases.has('waiting')) return 'waiting'
  const unseen = new Set(running.filter((tab) => tab.unseen).map(({ activity }) => activity.phase))
  if (unseen.has('error')) return 'error'
  if (phases.has('working')) return 'working'
  return unseen.has('done') ? 'done' : null
}

export interface ProjectStatus {
  indicator: ProjectIndicator
  /** How many running sessions wait; 0 unless the indicator is `waiting`. */
  waiting: number
}

/** The indicator of a project, with how many of its sessions wait (IDE-127). */
export function projectStatus(tabs: readonly SessionState[]): ProjectStatus | null {
  const indicator = projectIndicator(tabs)
  if (indicator === null) return null
  const waiting = tabs.filter((tab) => isRunning(tab) && tab.activity.phase === 'waiting').length
  return { indicator, waiting }
}

/** The status in words, for the tooltip and for screen readers. */
export function projectIndicatorDescription({ indicator, waiting }: ProjectStatus): string {
  return indicator === 'waiting' && waiting > 1
    ? t('claude.indicator.waitingMany', { count: waiting })
    : projectIndicatorText[indicator]
}

/**
 * The status bar: how many sessions run in all projects, and where how many of them wait.
 * Empty without a running session. Takes the projects in the order to name them in.
 */
export function totalSummaryText(
  projects: readonly { name: string; tabs: readonly SessionState[] }[],
): string {
  let running = 0
  let waiting = 0
  const waitingIn: string[] = []
  for (const { name, tabs } of projects) {
    const live = tabs.filter(isRunning)
    const here = live.filter(({ activity }) => activity.phase === 'waiting').length
    running += live.length
    waiting += here
    if (here > 0) waitingIn.push(name)
  }
  if (running === 0) return ''
  const total = t('claude.summary.running', { count: running })
  if (waiting === 0) return total
  const names = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(waitingIn)
  return t('claude.summary.waiting', { total, count: waiting, projects: names })
}

export interface SessionEntry {
  id: string
  title: string
  /** What claude does, in German. */
  state: string
  waiting: boolean
  /** The name of the copy (worktree) the session works in; null in the project folder. */
  copy: string | null
}

export interface SessionGroup {
  projectId: string
  projectName: string
  sessions: SessionEntry[]
}

/**
 * The running sessions of all projects for the list behind the status bar, grouped by project.
 * Waiting sessions come first within a project, and projects with a waiting session come first;
 * otherwise the order of the projects and tabs stays.
 */
export function runningSessionGroups(
  projects: readonly {
    id: string
    name: string
    tabs: readonly (SessionState & { id: string; title: string })[]
    copies: Readonly<Record<string, Pick<CopyInfo, 'name'>>>
  }[],
): SessionGroup[] {
  const groups = projects.flatMap(({ id, name, tabs, copies }): SessionGroup[] => {
    const entries = tabs.filter(isRunning).map((tab) => ({
      id: tab.id,
      title: tab.title,
      state: claudeStatusText(tab.activity),
      waiting: tab.activity.phase === 'waiting',
      copy: copies[tab.id]?.name ?? null,
    }))
    if (entries.length === 0) return []
    // `sort` is stable: the order of the tabs stays within each of the two kinds.
    const sessions = entries.sort((a, b) => Number(b.waiting) - Number(a.waiting))
    return [{ projectId: id, projectName: name, sessions }]
  })
  return groups.sort(
    (a, b) => Number(b.sessions[0]?.waiting === true) - Number(a.sessions[0]?.waiting === true),
  )
}
