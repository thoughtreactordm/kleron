import { describe, expect, it } from 'vitest'
import { changesSignature, diffCatalogs, mergeSnapshot, relativeMove } from '../diff'
import type { CatalogChange, CatalogSnapshot, SnapshotModel } from '../diff'

const PREV_AT = Date.parse('2026-10-19T12:00:00.000Z')
const NEXT_AT = Date.parse('2026-10-26T12:00:00.000Z')

const sonnetPrev: SnapshotModel = {
  id: 'anthropic/claude-sonnet-4.5',
  label: 'Claude Sonnet 4.5',
  promptPerM: 3,
  completionPerM: 15,
  contextLength: 200_000
}
const haikuPrev: SnapshotModel = {
  id: 'anthropic/claude-haiku-4.5',
  label: 'Claude Haiku 4.5',
  promptPerM: 1,
  completionPerM: 5,
  contextLength: 200_000
}
const flashPrev: SnapshotModel = {
  id: 'google/gemini-2.5-flash',
  label: 'Gemini 2.5 Flash',
  promptPerM: 0,
  completionPerM: 0,
  contextLength: 1_000_000
}
const mini: SnapshotModel = {
  id: 'openai/gpt-4.1-mini',
  label: 'GPT-4.1 mini',
  promptPerM: 0.4,
  completionPerM: 1.6,
  contextLength: 1_047_576
}

const sonnetNext: SnapshotModel = {
  id: 'anthropic/claude-sonnet-4.5',
  label: 'Claude Sonnet 4.5',
  promptPerM: 3.75,
  completionPerM: 16.5,
  contextLength: 1_000_000
}
const haikuNext: SnapshotModel = {
  id: 'anthropic/claude-haiku-4.5',
  label: 'Claude Haiku 4.5',
  promptPerM: 1,
  completionPerM: 5,
  contextLength: 128_000
}
const flashNext: SnapshotModel = {
  id: 'google/gemini-2.5-flash',
  label: 'Gemini 2.5 Flash',
  promptPerM: 0.15,
  completionPerM: 0.6,
  contextLength: 1_000_000
}
const gpt5: SnapshotModel = {
  id: 'openai/gpt-5',
  label: 'GPT-5',
  promptPerM: 1.25,
  completionPerM: 10,
  contextLength: 400_000
}

const openrouterPrev: SnapshotModel[] = [sonnetPrev, haikuPrev, flashPrev, mini]
const openrouterNext: SnapshotModel[] = [flashNext, sonnetNext, gpt5, haikuNext]

const kiroAuto: SnapshotModel = { id: 'auto', label: 'Auto' }
const kiroSonnet: SnapshotModel = { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5' }
const kiroHaiku: SnapshotModel = { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' }
const kiroOpus: SnapshotModel = { id: 'claude-opus-4.6', label: 'Claude Opus 4.6' }

const kiroPrev: SnapshotModel[] = [kiroAuto, kiroSonnet, kiroHaiku]
const kiroNext: SnapshotModel[] = [
  { ...kiroAuto, promptPerM: 1, completionPerM: 2 },
  { ...kiroSonnet, contextLength: 200_000 },
  kiroOpus
]

const qwen: SnapshotModel = {
  id: 'alibaba/qwen3-coder',
  label: 'Qwen3 Coder',
  promptPerM: 0.3,
  completionPerM: 1.2,
  contextLength: 262_144
}

/** Week of 19 Oct: OpenRouter priced, Kiro with no price or context. */
const prev: CatalogSnapshot = {
  takenAt: PREV_AT,
  sources: [
    { source: 'openrouter', ok: true, models: openrouterPrev },
    { source: 'kiro', ok: true, models: kiroPrev }
  ]
}

/** Week of 26 Oct. Sources are listed out of order on purpose. */
const next: CatalogSnapshot = {
  takenAt: NEXT_AT,
  sources: [
    { source: 'openrouter', ok: true, models: openrouterNext },
    { source: 'vercel', ok: true, models: [qwen] },
    { source: 'kiro', ok: true, models: kiroNext }
  ]
}

const expected: CatalogChange[] = [
  { kind: 'added', source: 'kiro', model: kiroOpus },
  { kind: 'removed', source: 'kiro', model: kiroHaiku },
  { kind: 'added', source: 'openrouter', model: gpt5 },
  { kind: 'removed', source: 'openrouter', model: mini },
  {
    kind: 'price',
    source: 'openrouter',
    id: 'anthropic/claude-sonnet-4.5',
    label: 'Claude Sonnet 4.5',
    before: { promptPerM: 3, completionPerM: 15 },
    after: { promptPerM: 3.75, completionPerM: 16.5 },
    ratio: 0.25
  },
  {
    kind: 'price',
    source: 'openrouter',
    id: 'google/gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    before: { promptPerM: 0, completionPerM: 0 },
    after: { promptPerM: 0.15, completionPerM: 0.6 },
    ratio: Infinity
  },
  {
    kind: 'context',
    source: 'openrouter',
    id: 'anthropic/claude-haiku-4.5',
    label: 'Claude Haiku 4.5',
    before: 200_000,
    after: 128_000
  },
  {
    kind: 'context',
    source: 'openrouter',
    id: 'anthropic/claude-sonnet-4.5',
    label: 'Claude Sonnet 4.5',
    before: 200_000,
    after: 1_000_000
  }
]

function snap(source: string, models: SnapshotModel[], takenAt = NEXT_AT): CatalogSnapshot {
  return { takenAt, sources: [{ source, ok: true, models }] }
}

describe('catalog snapshot diff', () => {
  it('reports adds, removals, reprices, and context changes in order', () => {
    expect(relativeMove(0, 0)).toBe(0)
    expect(relativeMove(0, 0.15)).toBe(Infinity)
    expect(relativeMove(3, 3.75)).toBe(0.25)
    expect(relativeMove(15, 16.5)).toBeCloseTo(0.1)

    const changes = diffCatalogs(prev, next)
    expect(changes).toEqual(expected)
    expect(changes.filter((change) => change.source === 'vercel')).toEqual([])

    const reversed: CatalogSnapshot = {
      takenAt: next.takenAt,
      sources: [...next.sources]
        .reverse()
        .map((entry) => (entry.ok ? { ...entry, models: [...entry.models].reverse() } : entry))
    }
    expect(diffCatalogs(prev, reversed)).toEqual(expected)
  })

  it('ignores a price or context that is unknown on either side', () => {
    const changes = diffCatalogs(prev, next)
    expect(
      changes.filter((change) => change.source === 'kiro').map((change) => change.kind)
    ).toEqual(['added', 'removed'])

    const priced = mini
    const noRates: SnapshotModel = {
      id: priced.id,
      label: priced.label,
      contextLength: priced.contextLength
    }
    const noContext: SnapshotModel = {
      id: priced.id,
      label: priced.label,
      promptPerM: priced.promptPerM,
      completionPerM: priced.completionPerM
    }
    expect(diffCatalogs(snap('openrouter', [priced]), snap('openrouter', [noRates]))).toEqual([])
    expect(diffCatalogs(snap('openrouter', [noRates]), snap('openrouter', [priced]))).toEqual([])
    expect(diffCatalogs(snap('openrouter', [priced]), snap('openrouter', [noContext]))).toEqual([])
    expect(diffCatalogs(snap('openrouter', [noContext]), snap('openrouter', [priced]))).toEqual([])
    expect(
      diffCatalogs(
        snap('openrouter', [priced]),
        snap('openrouter', [{ ...priced, promptPerM: 9, completionPerM: undefined }])
      )
    ).toEqual([])
  })

  it('treats a missing previous snapshot, and a source new this week, as a baseline', () => {
    expect(diffCatalogs(null, next)).toEqual([])
    expect(mergeSnapshot(null, next)).toEqual(next)
    expect(diffCatalogs(prev, next).some((change) => change.source === 'vercel')).toBe(false)
  })

  it('skips a source that failed on either side, and merge keeps the last good read', () => {
    const kiroDown: CatalogSnapshot = {
      takenAt: NEXT_AT,
      sources: [
        { source: 'openrouter', ok: true, models: openrouterNext },
        { source: 'kiro', ok: false, error: 'no API key' },
        { source: 'gateway', ok: false, error: 'network unreachable' }
      ]
    }

    const changes = diffCatalogs(prev, kiroDown)
    expect(changes.every((change) => change.source === 'openrouter')).toBe(true)
    expect(changes.some((change) => change.kind === 'removed' && change.model.id === 'auto')).toBe(
      false
    )

    const merged = mergeSnapshot(prev, kiroDown)
    expect(merged.takenAt).toBe(NEXT_AT)
    expect(merged.sources).toEqual([
      kiroDown.sources[0],
      prev.sources[1],
      { source: 'gateway', ok: false, error: 'network unreachable' }
    ])

    const kiroWasDown: CatalogSnapshot = {
      takenAt: PREV_AT,
      sources: [prev.sources[0], { source: 'kiro', ok: false, error: 'no API key' }]
    }
    expect(diffCatalogs(kiroWasDown, next).some((change) => change.source === 'kiro')).toBe(false)

    const stillDown = mergeSnapshot(null, {
      takenAt: NEXT_AT,
      sources: [{ source: 'gateway', ok: false, error: 'network unreachable' }]
    })
    expect(stillDown.sources).toEqual([
      { source: 'gateway', ok: false, error: 'network unreachable' }
    ])
  })

  it('is empty for an unchanged catalog, including after a failed read is merged back', () => {
    expect(diffCatalogs(prev, prev)).toEqual([])
    expect(diffCatalogs(next, next)).toEqual([])

    const lapsed: CatalogSnapshot = {
      takenAt: NEXT_AT,
      sources: [prev.sources[0], { source: 'kiro', ok: false, error: 'no API key' }]
    }
    const stored = mergeSnapshot(prev, lapsed)
    expect(stored.sources[1]).toEqual(prev.sources[1])
    expect(diffCatalogs(prev, stored)).toEqual([])
  })

  it('signatures match equal lists and differ when a change does', () => {
    const changes = diffCatalogs(prev, next)
    expect(changesSignature(changes)).toBe(changesSignature([...changes].reverse()))
    expect(changesSignature(changes)).toBe(changesSignature(diffCatalogs(prev, next)))
    expect(changesSignature([])).toBe(changesSignature(diffCatalogs(prev, prev)))

    const repriced = changes.map((change) =>
      change.kind === 'price' && change.id === 'google/gemini-2.5-flash'
        ? { ...change, ratio: 0.25 }
        : change
    )
    expect(changesSignature(repriced)).not.toBe(changesSignature(changes))
  })

  it('keeps the first row when an id is repeated, and ignores sub-nano price noise', () => {
    const first: SnapshotModel = {
      id: 'auto',
      label: 'Auto',
      promptPerM: 1,
      completionPerM: 1,
      contextLength: 100
    }
    const again: SnapshotModel = {
      id: 'auto',
      label: 'Auto (dup)',
      promptPerM: 99,
      completionPerM: 99,
      contextLength: 9_999
    }
    expect(
      diffCatalogs(
        snap('kiro', [first, again]),
        snap('kiro', [first, { ...again, promptPerM: 1, contextLength: 1 }])
      )
    ).toEqual([])

    const quiet: SnapshotModel = {
      id: 'google/gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      promptPerM: 1,
      completionPerM: 1,
      contextLength: 1_000_000
    }
    expect(
      diffCatalogs(
        snap('openrouter', [quiet]),
        snap('openrouter', [{ ...quiet, promptPerM: 1 + 1e-12 }])
      )
    ).toEqual([])
    const nudged = diffCatalogs(
      snap('openrouter', [quiet]),
      snap('openrouter', [{ ...quiet, completionPerM: 1 + 1e-8 }])
    )
    expect(nudged.map((change) => change.kind)).toEqual(['price'])
  })
})
