export type GitRefType = 'head' | 'branch' | 'remote' | 'tag'

/**
 * Which refs seed the history walk: every ref (`all`), local branches and tags
 * only (`local`), or just the checked-out branch (`current`).
 */
export type GraphScope = 'all' | 'local' | 'current'

export interface GitRef {
  name: string
  type: GitRefType
}

export interface RawGraphCommit {
  hash: string
  parents: string[]
  refs: GitRef[]
  author: string
  date: string
  subject: string
}

export interface LaidOutCommit extends RawGraphCommit {
  lane: number
  parentLanes: number[]
  passThroughLanes: number[]
  color: string
}
