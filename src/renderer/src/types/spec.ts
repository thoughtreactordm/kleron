export interface SpecDoc {
  id: string // unique tab identifier
  filename: string // e.g. 'feature-auth.md'
  filepath: string // absolute path
  title: string // from first heading or filename
  isDirty: boolean
  content: string // current markdown content
}
