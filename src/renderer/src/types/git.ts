export type GitFileStatusValue =
  | 'new'
  | 'modified'
  | 'staged'
  | 'staged_modified'
  | 'ignored'
  | 'untracked'

export interface GitFileStatus {
  filepath: string // relative to project root, forward-slash separated
  status: GitFileStatusValue
}
