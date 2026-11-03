// =============================================================================
// Workspace search — ripgrep results shared by main and the renderer (WS29-4)
// =============================================================================

/** One Find-in-Files run. Globs are raw user text; the service normalizes them. */
export interface SearchStartOptions {
  query: string
  isRegex: boolean
  caseSensitive: boolean
  wholeWord: boolean
  include: string[]
  exclude: string[]
  /** Cap on matches. Omitted means the `explorer.search.maxResults` setting. */
  maxResults?: number
}

/** One matching line. `ranges` are character offsets into `preview`, not the file. */
export interface SearchMatch {
  rootId: string
  rootPath: string
  /** Path relative to `rootPath`, with forward slashes. */
  file: string
  absPath: string
  /** 1-based. */
  line: number
  /** 1-based character column of the first match on the line. */
  column: number
  preview: string
  ranges: { start: number; end: number }[]
}

export interface SearchResultsEvent {
  searchId: string
  matches: SearchMatch[]
}

export interface SearchDoneEvent {
  searchId: string
  truncated: boolean
  cancelled: boolean
  error?: string
  stats: { matches: number; files: number; durationMs: number }
}

/** Longest preview shipped to the renderer. Longer lines are windowed and clipped. */
export const SEARCH_PREVIEW_MAX_CHARS = 240
