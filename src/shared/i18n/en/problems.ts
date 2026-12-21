import type { Translated } from '../translation'
import type { problems as german } from '../de/problems'

/** English texts of the area "problems". The same keys as the German file. */
export const problems: Translated<typeof german> = {
  'problems.title': 'Problems',
  'problems.region': 'Problems in the project',
  'problems.show': 'Show problems',
  'problems.empty': 'No errors reported.',
  'problems.emptyNoServer': 'Not checked yet: no language server is running at the moment.',
  'problems.none': 'No errors',
  'problems.limited': 'Only the first {count} problems are shown. The numbers above count all of them.',
  'problems.hint':
    'Only files that were open or that the server knows. The project isn’t checked as a whole.',

  'problems.filter.label': 'Show',
  'problems.filter.all': 'All',
  'problems.filter.errors': 'Errors only',

  'problems.severity.error': 'Error',
  'problems.severity.warning': 'Warning',
  'problems.severity.info': 'Info',

  'problems.entry.label': '{severity}, line {line}, column {column}: {message}',
  'problems.entry.labelFrom': '{severity}, line {line}, column {column}: {message} ({origin})',

  'problems.stale.label': 'last',
  'problems.stale.hint': 'The server let go of the file: state from when it was last in front.',

  'problems.count.errors': { one: '{count} error', other: '{count} errors' },
  'problems.count.warnings': { one: '{count} warning', other: '{count} warnings' },
  'problems.count.infos': { one: '{count} info', other: '{count} infos' },
  'problems.count.files': { one: '{count} file', other: '{count} files' },
  'problems.summary': '{counts} in {files}',
}
