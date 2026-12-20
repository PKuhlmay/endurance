import { dialog, type BrowserWindow } from 'electron'
import { t } from '../i18n'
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

/**
 * The native question before something goes to the Trash. It is asked here and not in the UI,
 * so that no call from the page can delete without the user's answer.
 */
export async function confirmTrash(
  window: BrowserWindow | null,
  { name, kind }: TrashCandidate,
): Promise<boolean> {
  if (window === null) return false
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    message: t('files.main.trash.title', { name }),
    detail: detailOf(kind),
    buttons: [t('files.main.trash.confirm'), t('common.cancel')],
    defaultId: 0,
    cancelId: 1,
  })
  return response === 0
}
