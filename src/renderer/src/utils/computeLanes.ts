import type { GitRef, LaidOutCommit, RawGraphCommit } from '@shared/gitGraph'
import { laneColor as defaultColorResolver } from './laneColor'

export type ColorResolver = (refs: GitRef[], tipHash: string) => string

/**
 * Assign each commit to a lane and emit edge info. Commits must be in topo
 * order, newest-first (i.e. the order returned by `git log --topo-order`).
 *
 * The output is row-local, like `git log --graph`: `parentLanes[i]` is the
 * lane parent `i` occupies in the NEXT row, not the parent's own row, and
 * `passThroughLanes` are the lines crossing this row top-to-bottom. A renderer
 * draws each row's edges into the next row only; a parent further down is
 * reached by its lane's pass-throughs, never by one long edge.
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

    // Every other line arriving from above continues below — including one a
    // parent edge collapses into, which still needs its segment through here.
    const passThroughLanes: number[] = []
    for (let idx = 0; idx < activeLanes.length; idx++) {
      if (activeLanes[idx] !== null) passThroughLanes.push(idx)
    }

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

/** Lanes the graph needs to be wide enough for. */
export function laneCount(rows: LaidOutCommit[]): number {
  let max = 0
  for (const c of rows) {
    max = Math.max(max, c.lane + 1)
    for (const k of c.parentLanes) max = Math.max(max, k + 1)
    for (const k of c.passThroughLanes) max = Math.max(max, k + 1)
  }
  return max
}

/** One stroke from a row's centre to the next row's centre. */
export interface GraphSegment {
  row: number
  fromLane: number
  toLane: number
  color: string
}

/**
 * The strokes a renderer draws for `rows` — every one spans exactly one row, so
 * no line can cut across the rows between a commit and a distant parent. The
 * last row's strokes run off the bottom toward parents outside the window.
 *
 * Colour follows the branch a line belongs to: a first-parent edge is the
 * child's branch, a merge edge is the merged branch, and a pass-through keeps
 * the colour of the edge that opened its lane — which is the colour of the dot
 * the lane ends at.
 */
export function graphSegments(rows: LaidOutCommit[]): GraphSegment[] {
  const colorOf = new Map(rows.map((c) => [c.hash, c.color]))
  const laneColors = new Map<number, string>()
  const segments: GraphSegment[] = []

  rows.forEach((c, row) => {
    laneColors.delete(c.lane)
    for (const lane of c.passThroughLanes) {
      segments.push({ row, fromLane: lane, toLane: lane, color: laneColors.get(lane) ?? c.color })
    }
    c.parents.forEach((parent, i) => {
      const lane = c.parentLanes[i]
      const color = i === 0 ? c.color : (colorOf.get(parent) ?? c.color)
      segments.push({ row, fromLane: c.lane, toLane: lane, color })
      // A lane the parent already travels down keeps its colour.
      if (!laneColors.has(lane)) laneColors.set(lane, color)
    })
  })

  return segments
}
