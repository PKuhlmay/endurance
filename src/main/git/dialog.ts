import type { BrowserWindow, MessageBoxOptions } from 'electron'
import { t } from '../i18n'
import { showQuestion } from '../native-dialog'
import type { DiscardQuestion } from './discard'

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

function wording({ kind, path, originalPath }: DiscardQuestion): [string, string] {
  const name = nameOf(path)
  switch (kind) {
    case 'restore':
      return [t('git.main.discard.restore.title', { name }), t('git.main.discard.restore.detail', { path })]
    case 'undelete':
      return [
        t('git.main.discard.undelete.title', { name }),
        t('git.main.discard.undelete.detail', { path }),
      ]
    case 'replace':
      return [t('git.main.discard.replace.title', { name }), t('git.main.discard.replace.detail', { path })]
    case 'trash':
      return [t('git.main.discard.trash.title', { name }), t('git.main.discard.trash.detail', { path })]
    case 'unstage':
      return [
        t('git.main.discard.unstage.title', { name }),
        t('git.main.discard.unstage.detail', { path }),
      ]
    case 'rename':
      return [
        t('git.main.discard.rename.title', { name }),
        t('git.main.discard.rename.detail', { originalPath: originalPath ?? '', path }),
      ]
  }
}

/** Cancelling is the default: what is discarded may be gone for good. */
export function discardMessage(question: DiscardQuestion): MessageBoxOptions {
  const [message, detail] = wording(question)
  return {
    type: 'warning',
    message,
    detail,
    buttons: [t('git.main.discard.confirm'), t('git.main.discard.cancel')],
    defaultId: 1,
    cancelId: 1,
  }
}

/**
 * The native question before something is discarded. It is asked here and not in the UI, so
 * that no call from the page can discard without the user's answer.
 */
export async function confirmDiscard(
  window: BrowserWindow | null,
  question: DiscardQuestion,
): Promise<boolean> {
  if (window === null) return false
  const { response } = await showQuestion(window, discardMessage(question))
  return response === 0
}
