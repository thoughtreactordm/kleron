import type { GitRef, LaidOutCommit, RawGraphCommit } from '@shared/gitGraph'
import { laneColor as defaultColorResolver } from './laneColor'

export type ColorResolver = (refs: GitRef[], tipHash: string) => string

/**
 * Assign each commit to a lane and emit edge info. Commits must be in topo
 * order, newest-first (i.e. the order returned by `git log --topo-order`).
 */
export function computeLanes(
  commits: RawGraphCommit[],
  colorResolver: ColorResolver = defaultColorResolver
): LaidOutCommit[] {
  if (commits.length === 0) return []

  const activeLanes: (string | null)[] = []
  const laneTipSet: boolean[] = []
  const laneColors: string[] = []

  function allocateSlot(prefer: number): number {
    for (let i = prefer; i < activeLanes.length; i++) {
      if (activeLanes[i] === null) return i
    }
    for (let i = 0; i < prefer; i++) {
      if (activeLanes[i] === null) return i
    }
    activeLanes.push(null)
    laneTipSet.push(false)
    laneColors.push('')
    return activeLanes.length - 1
  }

  const result: LaidOutCommit[] = []

  for (const commit of commits) {
    let lane = activeLanes.findIndex((h) => h === commit.hash)
    if (lane === -1) {
      lane = allocateSlot(0)
    }

    if (!laneTipSet[lane]) {
      laneTipSet[lane] = true
      laneColors[lane] = colorResolver(commit.refs, commit.hash)
    }
    const color = laneColors[lane]

    // Free this commit's slot — a first-parent may reclaim it below.
    activeLanes[lane] = null

    const parentLanes: number[] = []
    for (let p = 0; p < commit.parents.length; p++) {
      const parent = commit.parents[p]
      const existing = activeLanes.findIndex((h) => h === parent)
      if (existing !== -1) {
        parentLanes.push(existing)
        continue
      }
      let k: number
      if (p === 0 && activeLanes[lane] === null) {
        // First parent extends the current lane segment — preserve tip + color.
        k = lane
      } else {
        // New segment; the parent commit will set tip + color when processed.
        k = allocateSlot(p === 0 ? 0 : lane)
        laneTipSet[k] = false
        laneColors[k] = ''
      }
      activeLanes[k] = parent
      parentLanes.push(k)
    }

    // Any slot still null after parent placement is fully terminated — reset
    // its segment state so a future allocation starts a fresh lane.
    for (let idx = 0; idx < activeLanes.length; idx++) {
      if (activeLanes[idx] === null) {
        laneTipSet[idx] = false
        laneColors[idx] = ''
      }
    }

    const passThroughLanes: number[] = []
    for (let idx = 0; idx < activeLanes.length; idx++) {
      if (activeLanes[idx] !== null && idx !== lane && !parentLanes.includes(idx)) {
        passThroughLanes.push(idx)
      }
    }

    result.push({
      ...commit,
      lane,
      parentLanes,
      passThroughLanes,
      color
    })

    // Trim trailing nulls so width stays minimal. Interior nulls are kept for
    // reuse — compacting them would cause visual lane jumps.
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop()
      laneTipSet.pop()
      laneColors.pop()
    }
  }

  return result
}
