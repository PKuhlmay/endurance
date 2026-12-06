import type { RecentProject } from '../../../../shared/start'

const minuteMs = 60_000
const dayMs = 24 * 60 * minuteMs

const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0)

/** When a project was last opened, as the start screen says it. */
export function formatOpenedAt(openedAt: number, now: number): string {
  const age = now - openedAt
  if (age < minuteMs) return 'gerade eben'
  if (age < 60 * minuteMs) {
    const minutes = Math.floor(age / minuteMs)
    return minutes === 1 ? 'vor 1 Minute' : `vor ${minutes} Minuten`
  }
  // Rounded, because a day with a change of the clocks is an hour shorter or longer.
  const days = Math.round((startOfDay(now) - startOfDay(openedAt)) / dayMs)
  if (days === 0) return 'heute'
  if (days === 1) return 'gestern'
  if (days < 7) return `vor ${days} Tagen`
  if (days < 14) return 'letzte Woche'
  if (days <= 28) return `vor ${Math.floor(days / 7)} Wochen`
  return date.format(openedAt)
}

/** macOS can name a folder with decomposed umlauts, while the keyboard types composed ones. */
const comparable = (text: string): string => text.normalize('NFC').toLocaleLowerCase('de-DE')

/** Every word of the search has to be in the name or the shown path. */
export function matchesSearch(project: RecentProject, search: string): boolean {
  const text = comparable(`${project.name}\n${project.displayPath}`)
  return comparable(search)
    .split(/\s+/)
    .every((word) => text.includes(word))
}
