import type { Translated } from '../translation'
import type { usage as german } from '../de/usage'

/** English texts of the area "usage". The same keys as the German file. */
export const usage: Translated<typeof german> = {
  'usage.megabytes': '{value} MB',
  'usage.gigabytes': '{value} GB',
  'usage.percent': '{value} %',
  'usage.label': '{memory} · {cpu} CPU',
  'usage.processes': { one: '{count} process', other: '{count} processes' },
  'usage.othersProcesses': { one: '{count} other process', other: '{count} other processes' },
  'usage.group.total': 'Whole app',
  'usage.group.main': 'Main process',
  'usage.group.electron': 'Windows and services',
  'usage.group.programs': 'Terminals and programs',
  'usage.name.window': 'Window (renderer)',
  'usage.name.graphics': 'Graphics (GPU)',
  'usage.name.service': 'Service',
  'usage.name.namedService': 'Service ({name})',
  'usage.name.network': 'Network service',
  'usage.name.claude': 'Claude session',
  'usage.name.languageServer': 'Language server ({name})',
  'usage.tooltip.line': '{group}: {details}',
  'usage.tooltip.details': '{processes}, {usage}',
  'usage.footnote.pss':
    'Memory as the proportional share (PSS) of each process, measured again every 10 seconds: what processes share is split between them. CPU is an average over about a minute.',
  'usage.footnote.footprint':
    'Memory as in Activity Monitor: the physical footprint of each process, measured again every 10 seconds. Shared libraries are not counted. CPU is an average over about a minute.',
  'usage.footnote.rss':
    'What is measured is the size each process occupies. Memory that processes share is counted more than once; the total is higher than what {system} counts as the memory of the app. CPU is an average over about a minute.',
  'usage.popover.title': 'Memory and CPU of the app',
  'usage.popover.memory': 'Memory',
  'usage.popover.cpu': 'CPU',
  'usage.popover.max': 'Max. {value}',
  'usage.popover.tenMinutesAgo': '10 min ago',
  'usage.popover.now': 'now',
  'usage.popover.split': 'Memory breakdown',
  'usage.popover.memoryChart':
    'Memory over the last 10 minutes: now {now}, peak {max}',
  'usage.popover.cpuChart': 'CPU over the last 10 minutes: now {now}, peak {max}',
  'usage.popover.biggest': 'Largest processes',
  'usage.popover.process': 'Process',
  'usage.popover.empty': 'No measurement yet.',
  'usage.popover.pid': 'PID {pid}',
}
