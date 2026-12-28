/**
 * Framework-agnostic adapter contract. The plugin owns file routing, node_modules exclusion,
 * magic-string edits and sourcemap generation; the adapter only parses and identifies native HTML
 * elements in its framework's file format.
 */

export interface SourceMapAdapter {
  /** Short identifier, e.g. 'vue', 'astro', 'react'. Used in diagnostics. */
  readonly name: string

  /**
   * Does this adapter claim the file? Called on every id the Vite transform
   * hook sees (with query strings already stripped). Adapters are consulted
   * in registration order; all matching adapters run (composable dispatch).
   */
  test(cleanId: string): boolean

  /**
   * Return null to skip the file (parse error, no taggable elements). Offsets are into the
   * ORIGINAL `code` string; the plugin applies them via magic-string, so adapters never mutate
   * source directly.
   */
  collectInjectionSites(code: string, ctx: AdapterContext): InjectionSite[] | null
}

export interface AdapterContext {
  /** Absolute path to the file (query-string stripped). */
  readonly absId: string
  /** Set to the same Vite id as absId, not a repo-root-relative path. */
  readonly relPath: string
  /** The plugin root (typically Vite's `config.root`). */
  readonly rootDir: string
}

export interface InjectionSite {
  /** Byte offset into the original `code` where the attribute should be inserted. */
  offset: number
  /** 1-based source line of the element's opening tag (for the attr value). */
  line: number
  /** 0-based source column of the element's opening tag (for the attr value). */
  column: number
}
