import { t } from '../i18n'

/** How long something has run, in one unit or two: "45 s", "12 min", "2 h 5 min", "3 Tage". */
export function runTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return t('processes.time.seconds', { count: seconds })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('processes.time.minutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('processes.time.hours', { hours, minutes: minutes % 60 })
  return t('processes.time.days', { count: Math.floor(hours / 24) })
}
