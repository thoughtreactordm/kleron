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
