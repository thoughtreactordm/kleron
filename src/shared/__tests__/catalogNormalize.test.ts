import { describe, expect, it } from 'vitest'
import seed from '../catalog/seed.json'
import { scoreEntry } from '../catalog/score'
import { normalizeCatalog, type NormalizedCatalog } from '../catalog/normalize'

const good = {
  id: 'demo:1b',
  tier: 'official-library',
  digest: 'a'.repeat(64),
  sizeBytes: 1000,
  quant: 'Q4_K_M',
  contextLength: 8192,
  paramsB: 1,
  capabilities: { tools: true },
  sourceUrl: 'https://ollama.com/library/demo',
  measured: []
}

const row = {
  hwLabel: 'GPU',
  ctx: 8192,
  tpsMedian: 10,
  tpsMin: 9,
  tpsMax: 11,
  nRuns: 5,
  measuredAt: '2026-12-20T00:00:00.000Z',
  provenance: 'measured_local'
}

function one(over: object): NormalizedCatalog {
  return normalizeCatalog({
    version: 1,
    updatedAt: '2026-12-21',
    entries: [{ ...good, ...over }]
  })
}

function entryOf(result: { file: unknown }): Record<string, unknown> {
  const file = result.file as { entries: Array<Record<string, unknown>> }
  return file.entries[0]
}

describe('normalizeCatalog', () => {
  it('keeps a good entry with vision and thinking false', () => {
    const result = one({})
    expect(result.dropped).toEqual([])
    const entry = entryOf(result)
    expect(entry.id).toBe('demo:1b')
    expect(entry.capabilities).toEqual({ vision: false, tools: true, thinking: false })
  })

  it('lets an official model go without a digest, since it then waits for a review', () => {
    const result = one({ digest: undefined })
    expect(result.dropped).toEqual([])
    expect(entryOf(result)).not.toHaveProperty('digest')
  })

  it('keeps active parameters only when there are fewer than in total', () => {
    const active = (paramsB: number, activeParamsB: unknown): unknown =>
      entryOf(one({ paramsB, activeParamsB })).activeParamsB
    expect(active(30.5, 3.3)).toBe(3.3)
    expect(active(3, 3)).toBeUndefined()
    expect(active(3, -1)).toBeUndefined()
    expect(active(3, '1')).toBeUndefined()
  })

  it('returns a null file for another version, null, a string and an array', () => {
    expect(
      normalizeCatalog({ version: 2, updatedAt: '2026-12-21', entries: [good] }).file
    ).toBeNull()
    expect(normalizeCatalog(null).file).toBeNull()
    expect(normalizeCatalog('nope').file).toBeNull()
    expect(normalizeCatalog([]).file).toBeNull()
  })

  it.each([
    [{ id: '../x' }, 'bad model name'],
    [{ id: '-rf' }, 'bad model name'],
    [{ digest: 'abc' }, 'bad digest'],
    [{ digest: undefined, tier: 'verified-publisher' }, 'bad digest'],
    [{ digest: 5 }, 'bad digest'],
    [{ tier: 'untrusted-community' }, 'unknown tier'],
    [{ sizeBytes: -1 }, 'bad size'],
    [{ sizeBytes: '5' }, 'bad size'],
    [{ sourceUrl: 'http://ollama.com/x' }, 'bad source address'],
    [{ sourceUrl: 'https://u:p@ollama.com/x' }, 'bad source address']
  ])('drops an entry with %o for reason %s', (over, reason) => {
    const result = one(over)
    expect(result.file?.entries).toHaveLength(0)
    expect(result.dropped).toEqual([{ id: { ...good, ...over }.id, reason }])
  })

  it('drops a duplicate id differing only in capitals', () => {
    const result = normalizeCatalog({
      version: 1,
      updatedAt: '2026-12-21',
      entries: [good, { ...good, id: 'DEMO:1b' }]
    }) as unknown as {
      file: { entries: unknown[] }
      dropped: Array<{ id: string; reason: string }>
    }
    expect(result.file.entries).toHaveLength(1)
    expect(result.dropped).toEqual([{ id: 'DEMO:1b', reason: 'duplicate' }])
  })

  it('never raises provenance beyond what the run count supports', () => {
    const local = one({ measured: [{ ...row, provenance: 'measured_local', nRuns: 2 }] })
    expect((entryOf(local).measured as Array<Record<string, unknown>>)[0].provenance).toBe(
      'anecdotal'
    )

    const community = one({
      measured: [{ ...row, provenance: 'measured_community' }]
    })
    expect((entryOf(community).measured as Array<Record<string, unknown>>)[0].provenance).toBe(
      'anecdotal'
    )

    const kept = one({ measured: [{ ...row, provenance: 'measured_community', machines: 3 }] })
    expect((entryOf(kept).measured as Array<Record<string, unknown>>)[0].provenance).toBe(
      'measured_community'
    )

    const strong = one({ measured: [row] })
    expect((entryOf(strong).measured as Array<Record<string, unknown>>)[0].provenance).toBe(
      'measured_local'
    )
  })

  it('removes a row with tpsMin above tpsMedian but keeps the entry', () => {
    const result = one({ measured: [{ ...row, tpsMin: 12 }] })
    expect(result.dropped).toEqual([])
    expect(entryOf(result).measured).toEqual([])
  })

  it('accepts the bundled seed file', () => {
    const result = normalizeCatalog(seed) as unknown as {
      file: { entries: Array<Record<string, unknown>> }
      dropped: unknown[]
    }
    expect(result.dropped).toEqual([])
    expect(result.file.entries).toHaveLength(seed.entries.length)
    for (const entry of result.file.entries) {
      const measured = entry.measured as Array<Record<string, unknown>>
      if (entry.digest === undefined) expect(measured).toEqual([])
      for (const m of measured) expect([m.provenance, m.nRuns]).toEqual(['anecdotal', 2])
    }
  })

  it.each([8, 12, 16, 24])('lists several models that fit a %i GB card with room', (gb) => {
    const vramTotalMiB = gb * 1024
    const machine = { vramTotalMiB, ramTotalMiB: 32768, os: 'x', warnings: [] }
    const fitting = seed.entries.filter(({ sizeBytes }) =>
      ['perfect', 'good'].includes(scoreEntry({ sizeBytes }, machine, { numCtx: 8192 }).band)
    )
    expect(fitting.length).toBeGreaterThanOrEqual(2)
    const biggest = Math.max(...fitting.map((e) => e.sizeBytes))
    expect(biggest).toBeGreaterThan(vramTotalMiB * 1024 * 1024 * 0.4)
  })

  it('keeps what a handheld or Linux row says about its power limit, driver and kernel', () => {
    const extra = { powerPreset: '25W', driver: 'Mesa 26.3', kernel: '7.1.2' }
    const measured = [
      { ...row, ...extra },
      { ...row, powerPreset: 25, driver: '' }
    ]
    const rows = entryOf(one({ measured })).measured as Array<Record<string, unknown>>
    expect(rows[0]).toMatchObject(extra)
    expect(Object.keys(rows[1])).toEqual(Object.keys(row))
  })
})
