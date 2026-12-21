/** German texts of the area "usage". Keys start with "usage.". */
export const usage = {
  'usage.megabytes': '{value} MB',
  'usage.gigabytes': '{value} GB',
  'usage.percent': '{value} %',
  'usage.label': '{memory} · {cpu} CPU',
  'usage.processes': { one: '{count} Prozess', other: '{count} Prozesse' },
  'usage.othersProcesses': { one: '{count} weiterer Prozess', other: '{count} weitere Prozesse' },
  'usage.group.total': 'Ganze App',
  'usage.group.main': 'Hauptprozess',
  'usage.group.electron': 'Fenster und Dienste',
  'usage.group.programs': 'Terminals und Programme',
  'usage.name.window': 'Fenster (Renderer)',
  'usage.name.graphics': 'Grafik (GPU)',
  'usage.name.service': 'Dienst',
  'usage.name.namedService': 'Dienst ({name})',
  'usage.name.network': 'Netzwerkdienst',
  'usage.name.claude': 'Claude-Sitzung',
  'usage.name.languageServer': 'Sprachserver ({name})',
  'usage.tooltip.line': '{group}: {details}',
  'usage.tooltip.details': '{processes}, {usage}',
  'usage.footnote.pss':
    'Speicher als proportionaler Anteil (PSS) je Prozess, alle 10 Sekunden neu gemessen: Was sich Prozesse teilen, wird anteilig verteilt. Die CPU ist ein Mittel über etwa eine Minute.',
  'usage.footnote.footprint':
    'Speicher wie in der Aktivitätsanzeige: der physische Fußabdruck jedes Prozesses, alle 10 Sekunden neu gemessen. Geteilte Bibliotheken sind nicht mitgezählt. Die CPU ist ein Mittel über etwa eine Minute.',
  'usage.footnote.rss':
    'Gemessen ist die belegte Größe je Prozess. Speicher, den sich Prozesse teilen, ist mehrfach gezählt; die Summe liegt über dem, was {system} als Speicher der App zählt. Die CPU ist ein Mittel über etwa eine Minute.',
  'usage.popover.title': 'Speicher und CPU der App',
  'usage.popover.memory': 'Speicher',
  'usage.popover.cpu': 'CPU',
  'usage.popover.max': 'Max. {value}',
  'usage.popover.tenMinutesAgo': 'vor 10 Min',
  'usage.popover.now': 'jetzt',
  'usage.popover.split': 'Aufteilung des Speichers',
  'usage.popover.memoryChart':
    'Verlauf des Speichers der letzten 10 Minuten: jetzt {now}, höchster Wert {max}',
  'usage.popover.cpuChart':
    'Verlauf der CPU der letzten 10 Minuten: jetzt {now}, höchster Wert {max}',
  'usage.popover.biggest': 'Größte Prozesse',
  'usage.popover.process': 'Prozess',
  'usage.popover.empty': 'Noch keine Messung.',
  'usage.popover.pid': 'PID {pid}',
} as const
