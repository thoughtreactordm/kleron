export interface MarkdownDoc {
  id: string
  filename: string
  filepath: string
  title: string
  isDirty: boolean
  content: string
}

/** @deprecated Use MarkdownDoc */
export type SpecDoc = MarkdownDoc

/** How a doc survives a TipTap round-trip (see `utils/proseFidelity.ts`). */
export interface FidelityReport {
  kind: 'identical' | 'style' | 'loss'
  /** Display names of what WYSIWYG would drop; empty unless `kind` is `loss`. */
  lost: string[]
  /** The body (no frontmatter) as TipTap writes it. */
  serializedBody: string
}

export type ProseMode = 'wysiwyg' | 'source'

/** A Prose tab: the doc plus the fidelity-guard state that keeps opens write-free. */
export interface ProseTab extends MarkdownDoc {
  /** Text the tab is clean against: as opened, or as last written to disk. */
  savedContent: string
  mode: ProseMode
  /** The last guard run: on open and on each switch back to WYSIWYG. */
  fidelity: FidelityReport
  /** `content` when the guard last ran; WYSIWYG output equal to `wysiwygBody` maps back to it. */
  wysiwygFrom: string
  /** The body WYSIWYG is loaded with. Changes only when the guard re-runs. */
  wysiwygBody: string
  /** Disk text from an external write that landed on unsaved edits; autosave waits until it's resolved. */
  conflict: string | null
  /** The file was deleted on disk while open. */
  orphaned: boolean
}
