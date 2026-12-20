import type { AppUsage, MemoryBasis, UsagePart } from '../../../shared/usage'
import { locale, t } from '../i18n'
import { currentPlatform, systemName, type Platform } from '../platform'

const MEGABYTE = 1024 * 1024

/** "412 MB", or "1,3 GB" from 1024 MB on. */
export function formatMemory(bytes: number): string {
  const megabytes = bytes / MEGABYTE
  // Rounded first, so that 1023.7 MB does not read as a 1024 MB that should be GB.
  // Whole megabytes are passed as text: below 1024 they have no group separator.
  if (Math.round(megabytes) < 1024) return t('usage.megabytes', { value: String(Math.round(megabytes)) })
  const gigabytes = new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
  return t('usage.gigabytes', { value: gigabytes.format(megabytes / 1024) })
}

/** "3 %": whole percent of one core. */
export function formatCpu(percent: number): string {
  // As text: the sum over many cores can pass 1000, and nobody wants a group separator there.
  return t('usage.percent', { value: String(Math.round(percent)) })
}

/** The text of the status bar item. */
export function usageLabel(part: UsagePart): string {
  return t('usage.label', { memory: formatMemory(part.memoryBytes), cpu: formatCpu(part.cpuPercent) })
}

/** The line under the numbers of the popover: what the memory is, and what it is not. */
export function memoryFootnote(basis: MemoryBasis, platform: Platform = currentPlatform()): string {
  if (basis === 'footprint' && platform !== 'darwin') return t('usage.footnote.pss')
  if (basis === 'footprint') return t('usage.footnote.footprint')
  return t('usage.footnote.rss', { system: systemName(platform) })
}

/** The split for the tooltip, one line per group. */
export function usageTooltip(usage: AppUsage): string {
  const line = (group: string, details: string): string =>
    t('usage.tooltip.line', { group, details })
  const withProcesses = (part: UsagePart): string =>
    t('usage.tooltip.details', {
      processes: t('usage.processes', { count: part.processes }),
      usage: usageLabel(part),
    })
  return [
    line(t('usage.group.total'), withProcesses(usage.total)),
    line(t('usage.group.main'), usageLabel(usage.main)),
    line(t('usage.group.electron'), withProcesses(usage.electron)),
    line(t('usage.group.programs'), withProcesses(usage.programs)),
  ].join('\n')
}
