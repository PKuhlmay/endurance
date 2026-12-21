import type { BrowserWindow } from 'electron'
import { t } from '../i18n'
import { showQuestion } from '../native-dialog'
import type { TrashCandidate } from './operations'

function detailOf(kind: TrashCandidate['kind']): string {
  switch (kind) {
    case 'file':
      return t('files.main.trash.detail.file')
    case 'folder':
      return t('files.main.trash.detail.folder')
    case 'link':
      return t('files.main.trash.detail.link')
  }
}

/** More names than this end in an ellipsis. */
const namedAtMost = 6

function unsavedOf(unsaved: string[]): string | null {
  if (unsaved.length === 0) return null
  const names = unsaved.slice(0, namedAtMost).join(', ')
  return t('files.main.trash.unsaved', {
    names: unsaved.length > namedAtMost ? `${names}, …` : names,
  })
}

/**
 * The native question before something goes to the Trash. It is asked here and not in the UI,
 * so that no call from the page can delete without the user's answer.
 */
export async function confirmTrash(
  window: BrowserWindow | null,
  { name, kind, unsaved }: TrashCandidate,
): Promise<boolean> {
  if (window === null) return false
  const { response } = await showQuestion(window, {
    type: 'warning',
    message: t('files.main.trash.title', { name }),
    detail: [detailOf(kind), unsavedOf(unsaved)].filter(Boolean).join('\n\n'),
    buttons: [t('files.main.trash.confirm'), t('common.cancel')],
    // Cancelling is the default: Enter must not delete.
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}
