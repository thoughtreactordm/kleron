export type GitRefType = 'head' | 'branch' | 'remote' | 'tag'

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
