import type { Translated } from '../translation'
import type { search as german } from '../de/search'

/** English texts of the area "search". The same keys as the German file. */
export const search: Translated<typeof german> = {
  // The store: why a search or the file list is not complete or failed.
  'search.failure.rgMissing':
    'ripgrep (rg) was not found. Search needs it, installed for example with “brew install ripgrep”.',
  'search.failure.failed': 'The search failed.',
  'search.unreadable': 'Some files or folders could not be read.',
  'search.timedOut': 'Truncated: the search was stopped after {seconds} seconds.',
  'search.truncatedHits': 'Truncated: only the first {hits} hits are shown. Refine the search.',
  'search.truncatedFiles': 'Truncated: only the first {files} files are searched.',
  'search.longLines': 'Truncated: overlong lines are missing, in {names}.',
  'search.longLinesMore': 'Truncated: overlong lines are missing, in {names} and {others} more files.',

  // The results of a search.
  'search.results.line': 'Line {line}: {preview}',
  'search.results.more': 'Truncated: more hits in this file.',

  // Quick open.
  'search.quickOpen.label': 'Find file',
  'search.quickOpen.title': 'Find file ({shortcut})',
  'search.quickOpen.field': 'File name',
  'search.quickOpen.placeholder': 'Find file in {project}',
  'search.quickOpen.options': 'Matching files',
  'search.quickOpen.loading': 'Reading files …',
  'search.quickOpen.noFiles': 'No files.',
  'search.quickOpen.noMatch': 'No matching file.',
  'search.quickOpen.shown': '{shown} of {total} files. Type more to narrow down.',
  'search.quickOpen.incomplete': 'Some folders could not be read.',

  // The search in the left column.
  'search.pane.header': 'Search',
  'search.pane.label': 'Search in project',
  'search.pane.field': 'Search in project',
  'search.pane.searching': 'Searching …',
  'search.pane.noHits': 'No hits.',
  'search.pane.summary': {
    one: 'Hits: {hits} in {count} file',
    other: 'Hits: {hits} in {count} files',
  },
  'search.pane.notices': 'Search notices',
}
