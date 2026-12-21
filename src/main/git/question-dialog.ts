import type { BrowserWindow, MessageBoxOptions } from 'electron'
import type { GitActivity } from '../../shared/git-commit'
import { t } from '../i18n'
import { showQuestion } from '../native-dialog'
import type { GitQuestion } from './questions'

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** What the activity is called in a sentence. */
export function activityWord(activity: GitActivity): string {
  switch (activity) {
    case 'merge':
      return t('git.main.activity.merge')
    case 'rebase':
      return t('git.main.activity.rebase')
    case 'cherry-pick':
      return t('git.main.activity.cherryPick')
    case 'revert':
      return t('git.main.activity.revert')
    case 'am':
      return t('git.main.activity.am')
  }
}

/** Cancelling is the default of every question: what they are about is gone for good. */
export function questionMessage(question: GitQuestion): MessageBoxOptions {
  switch (question.kind) {
    case 'resolve-markers':
      return {
        type: 'warning',
        message: t('git.main.conflict.resolve.title', { name: nameOf(question.path) }),
        detail: t('git.main.conflict.resolve.detail', { path: question.path }),
        buttons: [t('git.main.conflict.resolve.confirm'), t('git.main.conflict.resolve.cancel')],
        defaultId: 1,
        cancelId: 1,
      }
    case 'abort': {
      const what = activityWord(question.activity)
      return {
        type: 'warning',
        message: t('git.main.conflict.abort.title', { what }),
        detail: t('git.main.conflict.abort.detail', { what }),
        buttons: [t('git.main.conflict.abort.confirm', { what }), t('git.main.conflict.abort.keep')],
        defaultId: 1,
        cancelId: 1,
      }
    }
    case 'discard-many':
      return {
        type: 'warning',
        message: t('git.main.discardMany.title', { count: question.paths.length }),
        detail: discardManyDetail(question),
        buttons: [t('git.main.discard.confirm'), t('git.main.discard.cancel')],
        defaultId: 1,
        cancelId: 1,
      }
  }
}

const listedNames = 8

function discardManyDetail({ paths, trashed, lost }: Extract<GitQuestion, { kind: 'discard-many' }>): string {
  const names = paths.slice(0, listedNames).join('\n')
  const more =
    paths.length > listedNames
      ? `\n${t('git.main.discardMany.more', { count: paths.length - listedNames })}`
      : ''
  const lines = [`${names}${more}`]
  if (trashed > 0) lines.push(t('git.main.discardMany.trashed', { count: trashed }))
  if (lost > 0) lines.push(t('git.main.discardMany.lost', { count: lost }))
  return lines.join('\n\n')
}

/** The native question. No window, no yes. */
export async function askNative(window: BrowserWindow | null, question: GitQuestion): Promise<boolean> {
  if (window === null) return false
  const { response } = await showQuestion(window, questionMessage(question))
  return response === 0
}
