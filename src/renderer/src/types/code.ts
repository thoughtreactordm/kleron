export interface CodeTab {
  id: string
  filepath: string
  title: string
  language: string
  content: string
  savedContent: string
  isDirty: boolean
  preview: boolean
}
