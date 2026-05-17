import { describe, expect, it } from 'vitest'
import type { RawGraphCommit } from '@shared/gitGraph'
import { computeLanes } from './computeLanes'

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
})
