/** What the window "Zweige und Kopien" says about worktrees, and how it groups them in rows. */
import type { CopyInfo } from '../../../shared/claude'
import { isAtOrBelowPath } from '../../../shared/files'
import { otherWorktrees, type Worktree } from '../../../shared/git-worktrees'
import { projectIndicator, type ProjectIndicator } from '../claude/status-summary'
import type { ClaudeTab } from '../stores/claude'

/** More strangers than this in one folder stand together in one row. */
export const maxLooseStrangers = 2

export type WorktreeRow =
  | { kind: 'worktree'; worktree: Worktree; /** Under an opened group. */ nested: boolean }
  | {
      kind: 'group'
      /** The folder that the members are in. */
      id: string
      label: string
      /** Where they are, for the eye: the folder with "…" for the name. */
      where: string
      members: Worktree[]
      expanded: boolean
    }

const parentOf = (folder: string): string => folder.slice(0, Math.max(folder.lastIndexOf('/'), 1))

/** "6 Kopien von Claude Code" for what Claude Code makes, otherwise by the folder's name. */
export function groupLabel(parent: string, count: number): string {
  if (parent.endsWith('/.claude/worktrees')) return `${count} Kopien von Claude Code`
  return `${count} weitere Kopien in ${parent.slice(parent.lastIndexOf('/') + 1)}`
}

/** A stranger: neither the main folder nor a copy that Endurance made. */
const isStranger = (worktree: Worktree): boolean => !worktree.isMain && worktree.copy === null

/**
 * The rows of the list. Strangers (not made by Endurance) that lie in the same folder and are
 * more than `maxLooseStrangers` stand in one row; `expanded` holds the folders whose members are
 * shown one by one, below a row that can take them together again. A group stands where its first
 * member would.
 */
export function worktreeRows(
  worktrees: readonly Worktree[],
  expanded: ReadonlySet<string>,
): WorktreeRow[] {
  const byParent = new Map<string, Worktree[]>()
  for (const worktree of worktrees.filter(isStranger)) {
    const parent = parentOf(worktree.folder)
    byParent.set(parent, [...(byParent.get(parent) ?? []), worktree])
  }
  const grouped = new Set(
    [...byParent].filter(([, members]) => members.length > maxLooseStrangers).map(([parent]) => parent),
  )

  const rows: WorktreeRow[] = []
  const started = new Set<string>()
  for (const worktree of worktrees) {
    const parent = parentOf(worktree.folder)
    if (!isStranger(worktree) || !grouped.has(parent)) {
      rows.push({ kind: 'worktree', worktree, nested: false })
      continue
    }
    if (started.has(parent)) continue
    started.add(parent)
    const members = byParent.get(parent) ?? []
    const open = expanded.has(parent)
    const first = members[0]
    const shown = first ? parentOf(first.displayPath) : ''
    rows.push({
      kind: 'group',
      id: parent,
      label: groupLabel(parent, members.length),
      where: `${shown === '' || shown === '/' ? '' : `${shown}/`}…`,
      members,
      expanded: open,
    })
    if (open) {
      for (const member of members) rows.push({ kind: 'worktree', worktree: member, nested: true })
    }
  }
  return rows
}

/** The worktrees that a row stands for. */
export const worktreesOfRow = (row: WorktreeRow): Worktree[] =>
  row.kind === 'worktree' ? [row.worktree] : row.members

/** The worktrees whose own row is in view, which is where the changed files are counted. */
export const shownWorktrees = (rows: readonly WorktreeRow[]): Worktree[] =>
  rows.flatMap((row) => (row.kind === 'worktree' ? [row.worktree] : []))

/** The head of the window: how many copies there are besides the project's own folder. */
export function copiesText(worktrees: readonly Worktree[]): string {
  const count = otherWorktrees(worktrees)
  if (count === 0) return 'keine weiteren Kopien'
  return count === 1 ? '1 Kopie' : `${count} Kopien`
}

/** The changed files of a worktree: null while they are being counted. */
export function changesText(count: number | null | undefined): string | null {
  if (count === undefined) return null
  if (count === null) return 'Änderungen unbekannt'
  if (count === 0) return 'keine Änderungen'
  return count === 1 ? '1 Änderung' : `${count} Änderungen`
}

/** Whether a copy can be removed, and if not, why. Strangers and the main folder have none. */
export type RemoveState =
  | { kind: 'none' }
  | { kind: 'ready' }
  | { kind: 'blocked'; reason: string }

export interface WorktreeActionState {
  /** "Als Projekt öffnen". */
  open: boolean
  /** "Im Finder zeigen". */
  reveal: boolean
  remove: RemoveState
}

/** What the page knows about who uses a folder; the main process checks all of it again. */
export interface WorktreeUsers {
  /** The folders of the open projects. */
  projectRoots: readonly string[]
  /** The folders that Claude sessions work in. */
  sessionFolders: readonly string[]
}

/**
 * Which actions a worktree offers. The reasons are what the main process would refuse for, so
 * that the button says it before it is pressed.
 */
export function worktreeActions(
  worktree: Worktree,
  { projectRoots, sessionFolders }: WorktreeUsers,
): WorktreeActionState {
  const base = { open: !worktree.here && !worktree.missing, reveal: !worktree.missing }
  if (worktree.isMain || worktree.copy === null) return { ...base, remove: { kind: 'none' } }
  const blocked = (reason: string): WorktreeActionState => ({
    ...base,
    remove: { kind: 'blocked', reason },
  })
  if (worktree.missing) return blocked('Der Ordner ist nicht mehr da.')
  if (worktree.locked) return blocked('Die Kopie ist gesperrt (git worktree lock).')
  if (projectRoots.some((root) => isAtOrBelowPath(root, worktree.folder))) {
    return blocked('Sie ist noch als Projekt-Tab offen.')
  }
  if (sessionFolders.some((folder) => isAtOrBelowPath(folder, worktree.folder))) {
    return blocked('Eine Claude-Sitzung arbeitet noch darin.')
  }
  return { ...base, remove: { kind: 'ready' } }
}

/**
 * What the Claude sessions of the project do in the worktree at `folder`: the one that waits for
 * the user wins over the one that works. Only sessions that run in a copy count.
 */
export function sessionIndicator(
  folder: string,
  tabs: readonly Pick<ClaudeTab, 'id' | 'status' | 'activity'>[],
  copies: Readonly<Record<string, Pick<CopyInfo, 'folder'>>>,
): ProjectIndicator | null {
  return projectIndicator(tabs.filter((tab) => copies[tab.id]?.folder === folder))
}
