import { describe, expect, it } from 'vitest'
import { resolveSpaceQuery, type SpaceEntry } from '../spaces'

const entry = (id: string, name: string): SpaceEntry => ({
  id,
  kind: 'project',
  name,
  location: { type: 'local', path: `/p/${id}` },
  pinned: false,
  lastOpened: '2026-11-15T00:00:00.000Z'
})

const entries = [entry('id-k', 'Kleron'), entry('id-o1', 'Oscine'), entry('id-o2', 'oscine')]

// spec-hub H30: a Hub-chat tool names its space by id or name.
describe('resolveSpaceQuery', () => {
  it('finds a space by id', () => {
    expect(resolveSpaceQuery(entries, 'id-o2')).toEqual({ ok: true, entry: entries[2] })
  })

  it('finds a space by name, ignoring case and surrounding spaces', () => {
    expect(resolveSpaceQuery(entries, '  kLERON ')).toEqual({ ok: true, entry: entries[0] })
  })

  it('prefers an exact id over a name', () => {
    const clash = [entry('Kleron', 'Other'), entry('id-k', 'Kleron')]
    expect(resolveSpaceQuery(clash, 'Kleron')).toEqual({ ok: true, entry: clash[0] })
  })

  it('fails an ambiguous name with every match', () => {
    expect(resolveSpaceQuery(entries, 'Oscine')).toEqual({
      ok: false,
      reason: 'ambiguous',
      matches: [entries[1], entries[2]]
    })
  })

  it('fails an unknown name with no matches', () => {
    expect(resolveSpaceQuery(entries, 'Nope')).toEqual({
      ok: false,
      reason: 'unknown',
      matches: []
    })
  })
})
