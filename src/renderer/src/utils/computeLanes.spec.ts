import { describe, expect, it } from 'vitest'
import type { LaidOutCommit, RawGraphCommit } from '@shared/gitGraph'
import { computeLanes, graphSegments, laneCount } from './computeLanes'

function commit(hash: string, parents: string[] = []): RawGraphCommit {
  return {
    hash,
    parents,
    refs: [],
    author: 'a',
    date: '2026-01-01T00:00:00Z',
    subject: hash
  }
}

const noColor = (): string => 'x'

/**
 * Replay the laid-out rows against the DAG and assert the row-local topology a
 * renderer draws is faithful: a line only enters a row if it leaves the row
 * above, a dot has an incoming line exactly when a child is on screen, no lane
 * carries two commits at once, and every parent edge reaches its parent's dot
 * (or runs off the bottom when the parent is outside the window).
 */
function assertFaithful(out: LaidOutCommit[]): void {
  const inWindow = new Set(out.map((c) => c.hash))
  const hasChild = new Set(out.flatMap((c) => c.parents.filter((p) => inWindow.has(p))))
  // lane -> the commit that lane is carrying down to
  const carrying = new Map<number, string>()

  out.forEach((c, row) => {
    const check = (ok: boolean, why: string): void => {
      if (!ok) expect.fail(`row ${row} (${c.hash}): ${why}`)
    }
    check((carrying.get(c.lane) === c.hash) === hasChild.has(c.hash), 'incoming line iff child')
    for (const [lane, target] of carrying) {
      check(lane === c.lane || target !== c.hash, `lane ${lane} never reaches its commit`)
    }
    carrying.delete(c.lane)

    check(new Set(c.parentLanes).size === c.parents.length, 'parents share a lane')
    const through = [...c.passThroughLanes].sort()
    const expected = [...carrying.keys()].sort()
    check(through.join() === expected.join(), `pass-throughs ${through} != ${expected}`)
    c.parents.forEach((p, i) => {
      const lane = c.parentLanes[i]
      const held = carrying.get(lane)
      check(held === undefined || held === p, `lane ${lane} double-booked`)
      carrying.set(lane, p)
    })
  })
}

/** Deterministic PRNG so a failing seed reproduces. */
function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A branchy random history — long-lived branches, merges, octopus merges and
 * unrelated roots — emitted newest-first in a random valid topological order,
 * the only ordering guarantee `git log --topo-order` gives the layout.
 */
function randomHistory(seed: number, size: number): RawGraphCommit[] {
  const rand = mulberry32(seed)
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]
  const commits: RawGraphCommit[] = []
  const heads: string[] = []
  for (let i = 0; i < size; i++) {
    const hash = `c${i}`
    const parents: string[] = []
    if (heads.length > 0 && rand() > 0.03) {
      const base = rand() < 0.7 ? pick(heads) : pick(commits).hash
      parents.push(base)
      const extra = rand() < 0.2 ? (rand() < 0.15 ? 2 : 1) : 0
      for (let e = 0; e < extra; e++) {
        const other = rand() < 0.6 ? pick(heads) : pick(commits).hash
        if (!parents.includes(other)) parents.push(other)
      }
      for (const p of parents) {
        const at = heads.indexOf(p)
        if (at !== -1 && rand() < 0.8) heads.splice(at, 1)
      }
    }
    heads.push(hash)
    commits.push(commit(hash, parents))
  }

  const pendingChildren = new Map(commits.map((c) => [c.hash, 0]))
  for (const c of commits)
    for (const p of c.parents) pendingChildren.set(p, pendingChildren.get(p)! + 1)
  const byHash = new Map(commits.map((c) => [c.hash, c]))
  const ready = commits.filter((c) => pendingChildren.get(c.hash) === 0)
  const ordered: RawGraphCommit[] = []
  while (ready.length > 0) {
    const next = ready.splice(Math.floor(rand() * ready.length), 1)[0]
    ordered.push(next)
    for (const p of next.parents) {
      const left = pendingChildren.get(p)! - 1
      pendingChildren.set(p, left)
      if (left === 0) ready.push(byHash.get(p)!)
    }
  }
  return ordered
}

describe('computeLanes', () => {
  it('returns [] for empty input', () => {
    expect(computeLanes([], noColor)).toEqual([])
  })

  it('linear history stays on lane 0', () => {
    // C -> B -> A (newest first)
    const out = computeLanes([commit('C', ['B']), commit('B', ['A']), commit('A')], noColor)
    expect(out.map((c) => c.lane)).toEqual([0, 0, 0])
    expect(out.every((c) => c.passThroughLanes.length === 0)).toBe(true)
    expect(out[0].parentLanes).toEqual([0])
    expect(out[1].parentLanes).toEqual([0])
    expect(out[2].parentLanes).toEqual([])
  })

  it('simple branch + merge: feature lane is freed at merge target', () => {
    // D is a merge of B (main) and C (feature off B).
    // Topo order newest-first: D, C, B, A
    const out = computeLanes(
      [commit('D', ['B', 'C']), commit('C', ['B']), commit('B', ['A']), commit('A')],
      noColor
    )
    const [D, C, B, A] = out
    expect(D.lane).toBe(0)
    expect(D.parentLanes).toEqual([0, 1])
    expect(C.lane).toBe(1)
    // C's only parent (B) is the same parent D already placed on lane 0.
    expect(C.parentLanes).toEqual([0])
    // D's line to B still has to cross C's row — the collapse must not drop it.
    expect(C.passThroughLanes).toEqual([0])
    // Lane 1 is freed after C — B and A only occupy lane 0.
    expect(B.lane).toBe(0)
    expect(A.lane).toBe(0)
  })

  it('three-way fan-out collapses to lane 0 at the shared parent', () => {
    // B has three children E, D, C (all parent B). Topo: E, D, C, B, A.
    const out = computeLanes(
      [commit('E', ['B']), commit('D', ['B']), commit('C', ['B']), commit('B', ['A']), commit('A')],
      noColor
    )
    const [E, D, C, B, A] = out
    // First child registers B on its own lane (continuation).
    expect(E.lane).toBe(0)
    expect(E.parentLanes).toEqual([0])
    // Subsequent children allocate a fresh lane and point their parent edge
    // back at the lane already holding B.
    expect(D.lane).toBeGreaterThan(0)
    expect(D.parentLanes).toEqual([0])
    expect(C.lane).toBeGreaterThan(0)
    expect(C.parentLanes).toEqual([0])
    // All three children's parent edges converge on lane 0, where B lives.
    expect(B.lane).toBe(0)
    expect(B.parentLanes).toEqual([0])
    expect(A.lane).toBe(0)
  })

  it('octopus merge routes every parent into its own lane', () => {
    // M is a 3-parent merge of independent commits P1, P2, P3.
    // Topo: M, P1, P2, P3
    const out = computeLanes(
      [commit('M', ['P1', 'P2', 'P3']), commit('P1'), commit('P2'), commit('P3')],
      noColor
    )
    const [M, P1, P2, P3] = out
    expect(M.lane).toBe(0)
    expect(M.parentLanes).toHaveLength(3)
    // Each parent lane is distinct.
    expect(new Set(M.parentLanes).size).toBe(3)
    // Subsequent parents prefer slots >= M.lane.
    expect(M.parentLanes[0]).toBe(0)
    expect(M.parentLanes[1]).toBeGreaterThan(0)
    expect(M.parentLanes[2]).toBeGreaterThan(0)
    // Each parent commit lands on the lane the merge placed it on.
    expect(P1.lane).toBe(M.parentLanes[0])
    expect(P2.lane).toBe(M.parentLanes[1])
    expect(P3.lane).toBe(M.parentLanes[2])
  })

  it('disjoint histories produce parallel lanes that never merge', () => {
    // Two roots A1 and A2 with no common ancestor.
    // Topo (interleaved): B1, B2, A1, A2
    const out = computeLanes(
      [commit('B1', ['A1']), commit('B2', ['A2']), commit('A1'), commit('A2')],
      noColor
    )
    const [B1, B2, A1, A2] = out
    expect(B1.lane).toBe(0)
    expect(B2.lane).toBe(1)
    expect(A1.lane).toBe(0)
    expect(A2.lane).toBe(1)
    // While A1 renders, lane 1 still carries A2 — pass-through line on lane 1.
    expect(A1.passThroughLanes).toContain(1)
    // No commit ever lists a parent on the other history's lane.
    expect(B1.parentLanes).toEqual([0])
    expect(B2.parentLanes).toEqual([1])
    expect(A1.parentLanes).toEqual([])
    expect(A2.parentLanes).toEqual([])
  })

  it('lane index is reused after a terminating branch', () => {
    // E -> D -> A on main, B off A on a feature lane that terminates at A,
    // then C is a brand new orphan with no parents.
    // Topo: E, D, B, C, A
    const out = computeLanes(
      [commit('E', ['D']), commit('D', ['A']), commit('B', ['A']), commit('C'), commit('A')],
      noColor
    )
    const [E, D, B, C, A] = out
    expect(E.lane).toBe(0)
    expect(D.lane).toBe(0)
    expect(B.lane).toBe(1)
    // C is the orphan — lane 1 was just trimmed after B, so C re-uses index 1.
    expect(C.lane).toBe(1)
    expect(C.parentLanes).toEqual([])
    expect(A.lane).toBe(0)
  })

  it('every hand-built fixture above lays out faithfully', () => {
    const fixtures = [
      [commit('C', ['B']), commit('B', ['A']), commit('A')],
      [commit('D', ['B', 'C']), commit('C', ['B']), commit('B', ['A']), commit('A')],
      [commit('E', ['B']), commit('D', ['B']), commit('C', ['B']), commit('B', ['A']), commit('A')],
      [commit('M', ['P1', 'P2', 'P3']), commit('P1'), commit('P2'), commit('P3')],
      [commit('B1', ['A1']), commit('B2', ['A2']), commit('A1'), commit('A2')],
      [commit('E', ['D']), commit('D', ['A']), commit('B', ['A']), commit('C'), commit('A')]
    ]
    for (const fixture of fixtures) assertFaithful(computeLanes(fixture, noColor))
  })

  it('random branchy histories lay out faithfully', () => {
    for (let seed = 1; seed <= 300; seed++) {
      assertFaithful(computeLanes(randomHistory(seed, 120), noColor))
    }
  })

  it('a truncated window (--max-count) lays out faithfully', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const history = randomHistory(seed, 200)
      assertFaithful(computeLanes(history.slice(0, 60), noColor))
    }
  })
})

describe('graphSegments', () => {
  // Every tip gets its own colour, so a wrong colour is visible in assertions.
  const tipColor = (_refs: unknown, tip: string): string => tip

  it('emits one single-row stroke per pass-through and per parent', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rows = computeLanes(randomHistory(seed, 120), tipColor)
      const drawn = rows.map(() => [] as string[])
      for (const s of graphSegments(rows)) drawn[s.row].push(`${s.fromLane}>${s.toLane}`)
      rows.forEach((c, row) => {
        const expected = [
          ...c.passThroughLanes.map((k) => `${k}>${k}`),
          ...c.parentLanes.map((k) => `${c.lane}>${k}`)
        ]
        if (drawn[row].sort().join() !== expected.sort().join()) {
          expect.fail(`seed ${seed} row ${row}: drew ${drawn[row]}, expected ${expected}`)
        }
      })
    }
  })

  it('colours a branch-off by the branch and a merge by the merged branch', () => {
    // M merges F (feature) into main; F branched off B.
    const rows = computeLanes(
      [commit('M', ['B', 'F']), commit('F', ['B']), commit('B', ['A']), commit('A')],
      tipColor
    )
    const segments = graphSegments(rows)
    // M -> F merge edge takes the feature's colour.
    expect(segments).toContainEqual({ row: 0, fromLane: 0, toLane: 1, color: 'F' })
    // F -> B branch-off curve stays the feature's colour; main runs past it.
    expect(segments).toContainEqual({ row: 1, fromLane: 1, toLane: 0, color: 'F' })
    expect(segments).toContainEqual({ row: 1, fromLane: 0, toLane: 0, color: 'M' })
  })

  it('a lane keeps the colour of the dot it ends at', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const rows = computeLanes(randomHistory(seed, 120), tipColor)
      // Walk bottom-up so each lane's next dot below is known in O(1).
      const segments = graphSegments(rows)
      const nextDot = new Map<number, string>()
      for (let row = rows.length - 1, i = segments.length - 1; row >= 0; row--) {
        for (; i >= 0 && segments[i].row === row; i--) {
          const s = segments[i]
          const end = nextDot.get(s.toLane)
          if (s.fromLane === s.toLane && end !== undefined && s.color !== end) {
            expect.fail(`seed ${seed} row ${row} lane ${s.toLane}: ${s.color} ends at ${end}`)
          }
        }
        nextDot.set(rows[row].lane, rows[row].color)
      }
    }
  })

  it('laneCount covers every lane a row touches', () => {
    const rows = computeLanes(
      [commit('M', ['P1', 'P2', 'P3']), commit('P1'), commit('P2'), commit('P3')],
      noColor
    )
    expect(laneCount(rows)).toBe(3)
    expect(laneCount([])).toBe(0)
  })
})
