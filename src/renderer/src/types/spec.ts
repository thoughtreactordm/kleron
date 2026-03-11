export interface SpecDoc {
  filename: string // e.g. 'feature-auth.md'
  filepath: string // absolute path
  title: string // from first heading or filename
  isDirty: boolean
  content: string // current markdown content
}
