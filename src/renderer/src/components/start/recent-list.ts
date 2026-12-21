import type { RecentProject } from '../../../../shared/start'
import { locale, t } from '../../i18n'

const minuteMs = 60_000
const dayMs = 24 * 60 * minuteMs

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0)

/** When a project was last opened, as the start screen says it. */
export function formatOpenedAt(openedAt: number, now: number): string {
  const age = now - openedAt
  if (age < minuteMs) return t('start.time.justNow')
  if (age < 60 * minuteMs) return t('start.time.minutes', { count: Math.floor(age / minuteMs) })
  // Rounded, because a day with a change of the clocks is an hour shorter or longer.
  const days = Math.round((startOfDay(now) - startOfDay(openedAt)) / dayMs)
  if (days === 0) return t('start.time.today')
  if (days === 1) return t('start.time.yesterday')
  if (days < 7) return t('start.time.days', { count: days })
  // From seven days on whole weeks, so 7 to 13 days read "vor 1 Woche", not "letzte Woche".
  if (days <= 28) return t('start.time.weeks', { count: Math.floor(days / 7) })
  return new Intl.DateTimeFormat(locale.value, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(openedAt)
}

/** macOS can name a folder with decomposed umlauts, while the keyboard types composed ones. */
const comparable = (text: string): string => text.normalize('NFC').toLocaleLowerCase(locale.value)

/** Every word of the search has to be in the name or the shown path. */
export function matchesSearch(project: RecentProject, search: string): boolean {
  const text = comparable(`${project.name}\n${project.displayPath}`)
  return comparable(search)
    .split(/\s+/)
    .every((word) => text.includes(word))
}
