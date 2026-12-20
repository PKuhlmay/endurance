/** What push and pull tell the user, in German. git's own words go below, as it said them. */
import type { GitActivity } from '../../../shared/git-commit'
import type { PullLeftovers, SyncResult } from '../../../shared/git-sync'
import type { LocalizedText } from '../../../shared/i18n'
import { t } from '../i18n'
import { secretStoreWord } from '../platform'

export type SyncAction = 'push' | 'pull'

export interface SyncMessage {
  /** What happened and what to do. */
  text: string
  /** What git said, as it said it. */
  detail: LocalizedText | null
}

const actionName = (action: SyncAction): string =>
  action === 'push' ? t('git.sync.push') : t('git.sync.pull')

/** What is going on, and how the terminal ends it: the same words for push and pull. */
function activityText(activity: GitActivity): string {
  switch (activity) {
    case 'merge':
      return t('git.sync.activity.merge')
    case 'rebase':
      return t('git.sync.activity.rebase')
    case 'cherry-pick':
      return t('git.sync.activity.cherryPick')
    case 'revert':
      return t('git.sync.activity.revert')
    case 'am':
      return t('git.sync.activity.am')
  }
}

/** A branch name in the middle of a sentence: quoted, or "dieser Zweig" if it is not known. */
const branchIn = (branch: string | null): string =>
  branch === null ? t('git.sync.branchThis') : t('git.sync.branchNamed', { branch })

/**
 * What the user is told after a push or pull that worked. `created`: the push was the one that
 * creates the branch on the server, which is news even if no commit had to be sent.
 */
export function noticeOf(action: SyncAction, changed: boolean, created = false): string {
  if (action === 'push' && created) return t('git.sync.notice.created')
  if (action === 'push') return changed ? t('git.sync.notice.pushed') : t('git.sync.notice.nothingToPush')
  return changed ? t('git.sync.notice.pulled') : t('git.sync.notice.upToDate')
}

/** A pull that was stopped after it had changed things: what it left, and what was done about it. */
function cancelledHalfway(name: string, left: PullLeftovers): string {
  const what =
    left.activity === 'rebase'
      ? t('git.sync.left.rebase')
      : left.activity === 'merge'
        ? t('git.sync.left.merge')
        : t('git.sync.left.other')
  const lines = [t('git.sync.cancelledHalfway', { name })]
  if (left.activity !== null) {
    lines.push(left.undone ? t('git.sync.left.undone', { what }) : t('git.sync.left.open', { what }))
  }
  if (left.stashed) lines.push(t('git.sync.left.stash'))
  return lines.join(' ')
}

/**
 * What the user is told after a push or pull that did not. `branch` is the one the user saw.
 * `created`: the push was the one that creates the branch on the server.
 */
export function failureOf(
  action: SyncAction,
  result: Extract<SyncResult, { ok: false }>,
  branch: string | null,
  created = false,
): SyncMessage {
  const name = actionName(action)
  const none = { detail: null }
  switch (result.reason) {
    case 'cancelled':
      return {
        text: 'left' in result ? cancelledHalfway(name, result.left) : t('git.sync.cancelled', { name }),
        ...none,
      }
    case 'unavailable':
      return { text: t('git.sync.unavailable', { name }), ...none }
    case 'head-moved':
      return { text: t('git.sync.headMoved', { name }), ...none }
    case 'detached':
      return {
        text: action === 'push' ? t('git.sync.detachedPush') : t('git.sync.detachedPull'),
        ...none,
      }
    case 'in-progress':
      return { text: activityText(result.activity), ...none }
    case 'git':
      return gitFailure(action, result, branch, created)
  }
}

function gitFailure(
  action: SyncAction,
  { problem, detail, activity }: Extract<SyncResult, { reason: 'git' }>,
  branch: string | null,
  created: boolean,
): SyncMessage {
  const name = actionName(action)
  const say = (text: string): SyncMessage => ({ text, detail })
  switch (problem) {
    case 'rejected':
      // Without a counterpart, "Pull" is not there to be used: the server's branch is another one.
      if (!created) return say(t('git.sync.rejected'))
      return say(
        branch === null
          ? t('git.sync.rejectedCreated', { target: t('git.sync.branchPlaceholder') })
          : t('git.sync.rejectedCreatedNamed', { branch, target: branch }),
      )
    case 'refused':
      return say(t('git.sync.refused'))
    case 'no-upstream':
      return say(t('git.sync.noUpstream', { subject: branchIn(branch) }))
    case 'no-remote':
      return say(t('git.sync.noRemote'))
    case 'conflict':
      return say(
        t('git.sync.conflict', {
          how: activity === null ? t('git.sync.conflictSolve') : activityText(activity),
        }),
      )
    case 'stash-conflict':
      return say(t('git.sync.stashConflict'))
    case 'authentication':
      return say(t('git.sync.authentication', { store: secretStoreWord() }))
    case 'network':
      return say(t('git.sync.network', { name }))
    case 'other':
      return say(
        detail === null ? t('git.sync.otherSilent', { name }) : t('git.sync.other', { name }),
      )
  }
}
