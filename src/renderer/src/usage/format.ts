import type { AppUsage, MemoryBasis, UsagePart } from '../../../shared/usage'
import { currentPlatform, systemName, type Platform } from '../platform'

const MEGABYTE = 1024 * 1024
const gigabytes = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** "412 MB", or "1,3 GB" from 1024 MB on. */
export function formatMemory(bytes: number): string {
  const megabytes = bytes / MEGABYTE
  // Rounded first, so that 1023.7 MB does not read as a 1024 MB that should be GB.
  if (Math.round(megabytes) < 1024) return `${Math.round(megabytes)} MB`
  return `${gigabytes.format(megabytes / 1024)} GB`
}

/** "3 %": whole percent of one core. */
export function formatCpu(percent: number): string {
  return `${Math.round(percent)} %`
}

/** The text of the status bar item. */
export function usageLabel(part: UsagePart): string {
  return `${formatMemory(part.memoryBytes)} · ${formatCpu(part.cpuPercent)} CPU`
}

/** The line under the numbers of the popover: what the memory is, and what it is not. */
export function memoryFootnote(basis: MemoryBasis, platform: Platform = currentPlatform()): string {
  if (basis === 'footprint' && platform !== 'darwin') {
    return 'Speicher als proportionaler Anteil (PSS) je Prozess, alle 10 Sekunden neu gemessen: Was sich Prozesse teilen, wird anteilig verteilt. Die CPU ist ein Mittel über etwa eine Minute.'
  }
  if (basis === 'footprint') {
    return 'Speicher wie in der Aktivitätsanzeige: der physische Fußabdruck jedes Prozesses, alle 10 Sekunden neu gemessen. Geteilte Bibliotheken sind nicht mitgezählt. Die CPU ist ein Mittel über etwa eine Minute.'
  }
  return `Gemessen ist die belegte Größe je Prozess. Speicher, den sich Prozesse teilen, ist mehrfach gezählt; die Summe liegt über dem, was ${systemName(platform)} als Speicher der App zählt. Die CPU ist ein Mittel über etwa eine Minute.`
}

const processes = (count: number): string => (count === 1 ? '1 Prozess' : `${count} Prozesse`)

/** The split for the tooltip, one line per group. */
export function usageTooltip(usage: AppUsage): string {
  return [
    `Ganze App: ${processes(usage.total.processes)}, ${usageLabel(usage.total)}`,
    `Hauptprozess: ${usageLabel(usage.main)}`,
    `Fenster und Dienste: ${processes(usage.electron.processes)}, ${usageLabel(usage.electron)}`,
    `Terminals und Programme: ${processes(usage.programs.processes)}, ${usageLabel(usage.programs)}`,
  ].join('\n')
}
