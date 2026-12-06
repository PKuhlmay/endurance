/** Interface of the "search" domain: file names and file contents of a project, with ripgrep. */
export const searchChannels = {
  listFiles: 'search:list-files',
  searchContent: 'search:search-content',
  cancel: 'search:cancel',
} as const

/** What one search may cost and return. Whatever is cut off is said in the result. */
export interface SearchLimits {
  /** File names in the list for quick open. */
  files: number
  /** Matching lines of one content search. */
  hits: number
  hitsPerFile: number
  /** Bytes of ripgrep's report about one line. A longer line is left out. */
  lineBytes: number
  timeoutMs: number
}

export const searchLimits: SearchLimits = {
  files: 100_000,
  hits: 2000,
  hitsPerFile: 100,
  lineBytes: 1024 * 1024,
  timeoutMs: 20_000,
}

export const maxQueryLength = 1000

/** The two kinds of search. Of each, one per project runs at a time. */
export type SearchKind = 'files' | 'content'

export type SearchFailure = 'rg-missing' | 'failed'

type Unfinished =
  /** A newer search of the same kind took over, or the project was closed. */
  { status: 'cancelled' } | { status: 'failed'; reason: SearchFailure }

export type FileListResult =
  | Unfinished
  | {
      status: 'done'
      /** Below the project's root, with "/" between the names, sorted. */
      files: string[]
      truncated: 'files' | 'time' | null
      /** Some folders or files could not be read. */
      incomplete: boolean
    }

/** One line that matches. */
export interface SearchHit {
  /** Counted from 1, as the editor splits the file into lines. */
  line: number
  /** Of the first match in the line, counted from 1, in the editor's (UTF-16) positions. */
  column: number
  /** Of that match, in the same positions. */
  length: number
  /** The line, or the part of it around the match; "…" stands for what was cut off. */
  preview: string
  /** Where the match is in `preview`. */
  start: number
  end: number
}

export interface FileHits {
  /** As in `FileListResult.files`. */
  path: string
  hits: SearchHit[]
  /** The file has more matching lines than these. */
  truncated: boolean
}

export type ContentResult =
  | Unfinished
  | {
      status: 'done'
      files: FileHits[]
      truncated: 'hits' | 'time' | null
      /** Files with lines that were too long to be searched. */
      longLines: string[]
      incomplete: boolean
    }

export interface SearchApi {
  /** The files of the project, without ignored ones, `.git` and `node_modules`. */
  listFiles(projectId: string): Promise<FileListResult>
  /** The text as it is, not a pattern. Upper case in it makes the search case sensitive. */
  searchContent(projectId: string, query: string): Promise<ContentResult>
  cancel(projectId: string, kind: SearchKind): Promise<void>
}
