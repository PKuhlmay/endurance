import { t } from '../i18n'
import { announce } from './announcer'

/** How long the number of hits has to stay the same before it is said (IDE-172). */
export const hitsDelay = 600

let pending: ReturnType<typeof setTimeout> | undefined

/**
 * Says how many hits a search has, once typing has paused: not after every key press, which
 * would talk over the user's own screen reader echo. A newer count replaces one that has not
 * been said yet. `null` takes the pending one back (the search ended).
 */
export function announceHits(count: number | null): void {
  clearTimeout(pending)
  if (count === null) return
  pending = setTimeout(() => {
    announce(count === 0 ? t('common.noHits') : t('common.hits', { count }))
  }, hitsDelay)
}
