import { maxOpenBytes, type RefusalReason, type SaveFailure } from '../../../../shared/editor'
import { isPicture, maxImageBytes } from '../../../../shared/images'
import { t } from '../../i18n'

const megabytes = maxOpenBytes / 1024 / 1024

/** Why a file is not shown. */
const refusals: Record<RefusalReason | 'missing', () => string> = {
  binary: () => t('editor.refusal.binary'),
  'not-utf8': () => t('editor.refusal.notUtf8'),
  'too-large': () => t('editor.refusal.tooLarge', { megabytes }),
  'not-a-file': () => t('editor.refusal.notAFile'),
  'no-access': () => t('editor.refusal.noAccess'),
  missing: () => t('editor.refusal.missing'),
}

export const refusalMessage = (reason: RefusalReason | 'missing'): string => refusals[reason]()

const imageMegabytes = maxImageBytes / 1024 / 1024

/** Why a file is not shown; for a picture, the limit is the one of images. */
export function refusalMessageOf(path: string, reason: RefusalReason | 'missing'): string {
  if (reason === 'too-large' && isPicture(path)) {
    return t('editor.refusal.pictureTooLarge', { megabytes: imageMegabytes })
  }
  return refusalMessage(reason)
}

const saveFailures: Record<SaveFailure, () => string> = {
  'read-only': () => t('editor.saveFailure.readOnly'),
  'no-access': () => t('editor.saveFailure.noAccess'),
  'not-a-file': () => t('editor.saveFailure.notAFile'),
  'disk-full': () => t('editor.saveFailure.diskFull'),
  busy: () => t('editor.saveFailure.busy'),
  'too-large': () => t('editor.saveFailure.tooLarge'),
  'invalid-text': () => t('editor.saveFailure.invalidText'),
  unknown: () => t('editor.saveFailure.unknown'),
}

export const saveFailureMessage = (failure: SaveFailure): string => saveFailures[failure]()
