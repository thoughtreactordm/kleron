import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  assertEnabled: vi.fn(),
  daemonVersion: vi.fn(),
  listModels: vi.fn(),
  probeMachine: vi.fn()
}))

vi.mock('../OllamaService', () => ({
  assertOllamaEnabled: mocks.assertEnabled,
  ollamaService: {
    listModels: mocks.listModels,
    probeModel: async () => ({ tools: true, contextLength: 131072 }),
    pullDeps: () => ({
      baseUrl: 'http://localhost:11434',
      limits: () => ({ budgetMiB: 0, reserveMiB: 0 }),
      freeBytes: async () => 1e12,
      pendingBytes: () => 0,
      daemonVersion: mocks.daemonVersion
    })
  }
}))
vi.mock('../OllamaHwfitService', () => ({
  manualVramMiB: () => 0,
  ollamaHwfitService: {
    probeMachineForModels: (...args: unknown[]) => mocks.probeMachine(...args)
  }
}))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))
vi.mock('../../security/auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))

import type { CatalogRow } from '../../../shared/catalog/types'
import { invalidateOllamaCatalogCache, listCatalog } from '../OllamaCatalogService'
import { ollamaCatalogStore } from '../OllamaCatalogStore'
import { ollamaLedger } from '../OllamaLedgerService'
import seed from '../../../shared/catalog/seed.json'

const MINE = { name: 'mine:7b', size: 4e9, digest: 'x' }
const BUNDLED = 'qwen3-coder:30b'
const SEEDED = seed.entries.length

let dir: string

function save(file: string, content: unknown): void {
  const text = typeof content === 'string' ? content : JSON.stringify(content)
  writeFileSync(join(dir, file), text)
}

async function rowOf(id: string): Promise<CatalogRow | undefined> {
  return (await listCatalog()).rows.find((r) => r.id === id)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ollama-catalog-'))
  ollamaCatalogStore.open(dir)
  ollamaLedger.open(dir)
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-21T00:00:00.000Z') })
  mocks.assertEnabled.mockReset()
  mocks.daemonVersion.mockReset().mockResolvedValue('0.35.0')
  mocks.listModels.mockReset().mockResolvedValue([])
  mocks.probeMachine.mockReset().mockResolvedValue({
    gpuName: 'NVIDIA GeForce RTX 5080',
    vramTotalMiB: 16384,
    vramFreeMiB: 16384,
    ramTotalMiB: 65536,
    os: 'x',
    warnings: []
  })
  invalidateOllamaCatalogCache()
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('listCatalog', () => {
  it('still lists the catalog when Ollama is down, with the install state unknown', async () => {
    mocks.listModels.mockRejectedValue(new Error('ECONNREFUSED'))
    const list = await listCatalog()
    expect(list.rows.map((r) => r.installed)).toEqual(Array(SEEDED).fill('unknown'))
    expect(list.warnings.join('\n')).toMatch(/isn't answering/)
  })

  it('shows a model from before Kleron as external and unmanaged', async () => {
    mocks.listModels.mockResolvedValue([MINE])
    const { rows } = await listCatalog()
    expect(rows.find((r) => r.id === MINE.name)).toMatchObject({
      inCatalog: false,
      installed: true,
      managed: false,
      trust: 'external'
    })
    expect(rows.filter((r) => r.inCatalog).map((r) => r.installed)).toEqual(
      Array(SEEDED).fill(false)
    )
  })

  it.each(['{nope', { version: 99, updatedAt: 'x', entries: [] }])(
    'ignores a bad overlay: %o',
    async (overlay) => {
      save('overlay.json', overlay)
      expect((await listCatalog()).rows).toHaveLength(SEEDED)
    }
  )

  it('lets an overlay add a row as not reviewed, but never replace a bundled one', async () => {
    const entry = {
      tier: 'official-library',
      digest: 'a'.repeat(64),
      sizeBytes: 4e9,
      quant: 'Q4_K_M',
      contextLength: 8192,
      paramsB: 7,
      capabilities: { tools: true },
      sourceUrl: 'https://example.com/x',
      measured: []
    }
    const entries = [
      { ...entry, id: 'brand-new:7b' },
      { ...entry, id: BUNDLED }
    ]
    save('overlay.json', { version: 1, updatedAt: '2026-12-21', entries })
    expect(await rowOf('brand-new:7b')).toMatchObject({ tier: 'untrusted-community' })
    expect((await rowOf(BUNDLED))?.digest).not.toBe(entry.digest)
    expect((await listCatalog()).rows).toHaveLength(SEEDED + 1)
  })

  it('estimates a mixture model from its active parameters', async () => {
    const speedOf = async (id: string): Promise<number> =>
      (await rowOf(id))?.scores[0].estimatedTps?.value ?? 0
    // Nearly twice the download of gemma4:12b, yet faster.
    expect(await speedOf('gpt-oss:20b')).toBeGreaterThan(await speedOf('gemma4:12b-it-q4_K_M'))
  })

  it('says when Ollama is on another machine', async () => {
    expect((await listCatalog()).remote).toBeUndefined()
    mocks.probeMachine.mockResolvedValue({ remote: true, os: 'remote', warnings: [] })
    expect((await listCatalog({ force: true })).remote).toBe(true)
  })

  it('says which hardware a listed speed was measured on, and how often', async () => {
    expect((await rowOf(BUNDLED))?.measuredTps?.on).toBe('RTX 5080, 2 runs')
  })

  it('uses a speed measured here only while the content is the same', async () => {
    const speed = { tps: 42, runs: 9, ctx: 8192, digest: 'x', measuredAt: '2026-12-21' }
    save('calibration.json', { factor: 1, speeds: { [MINE.name]: speed } })
    mocks.listModels.mockResolvedValue([MINE])
    expect((await rowOf(MINE.name))?.measuredTps).toMatchObject({ value: 42, on: 'this machine' })
    mocks.listModels.mockResolvedValue([{ ...MINE, digest: 'other' }])
    invalidateOllamaCatalogCache()
    expect((await rowOf(MINE.name))?.measuredTps).toBeUndefined()
  })

  it('shows a listed speed as an old one after 12 months', async () => {
    vi.setSystemTime(Date.parse('2027-12-22T00:00:00.000Z'))
    const row = await rowOf(BUNDLED)
    expect(row?.measuredTps).toBeUndefined()
    expect(row?.expiredTps).toMatchObject({ source: 'estimated' })
    expect(row?.expiredTps?.basis).toMatch(/over 12 months ago/)
  })

  it('compares the engine of a listed speed with the running Ollama', async () => {
    const measured = {
      hwLabel: 'GPU',
      ctx: 8192,
      tpsMedian: 10,
      tpsMin: 9,
      tpsMax: 11,
      nRuns: 3,
      measuredAt: '2026-12-20',
      provenance: 'measured_local',
      engineVersion: '0.33.0'
    }
    const entry = {
      id: 'aged:7b',
      tier: 'official-library',
      digest: 'a'.repeat(64),
      sizeBytes: 4e9,
      quant: 'Q4_K_M',
      contextLength: 8192,
      paramsB: 7,
      sourceUrl: 'https://example.com/x',
      measured: [measured]
    }
    save('overlay.json', { version: 1, updatedAt: '2026-12-21', entries: [entry] })
    expect((await rowOf('aged:7b'))?.expiredTps?.basis).toMatch(/2 releases before your 0\.35\.0/)

    mocks.daemonVersion.mockRejectedValue(new Error('no answer'))
    invalidateOllamaCatalogCache()
    expect((await rowOf('aged:7b'))?.measuredTps?.value).toBe(10)
  })

  it('prefers a listed speed in date to an old one measured here', async () => {
    const speed = { tps: 42, runs: 9, ctx: 8192, digest: 'x', measuredAt: '2025-01-01' }
    save('calibration.json', { factor: 1, speeds: { [BUNDLED]: speed, [MINE.name]: speed } })
    mocks.listModels.mockResolvedValue([{ ...MINE, name: BUNDLED }, MINE])
    expect((await rowOf(BUNDLED))?.measuredTps?.on).toBe('RTX 5080, 2 runs')
    expect((await rowOf(MINE.name))?.expiredTps?.value).toBe(42)
  })

  it('re-measures once the 60 s TTL has passed', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    try {
      await listCatalog()
      now.mockReturnValue(1_059_999)
      await listCatalog()
      expect(mocks.probeMachine).toHaveBeenCalledTimes(1)
      now.mockReturnValue(1_060_001)
      await listCatalog()
      expect(mocks.probeMachine).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })

  it('reuses a recent result; force and invalidation re-measure', async () => {
    await listCatalog()
    await listCatalog()
    expect(mocks.probeMachine).toHaveBeenCalledTimes(1)
    expect(mocks.listModels).toHaveBeenCalledTimes(1)

    await listCatalog({ force: true })
    expect(mocks.probeMachine).toHaveBeenCalledTimes(2)

    invalidateOllamaCatalogCache()
    await listCatalog()
    expect(mocks.probeMachine).toHaveBeenCalledTimes(3)
  })

  it('a force refresh during an in-flight build re-measures instead of taking the stale result', async () => {
    let release: ((v: unknown) => void) | undefined
    const machine = {
      gpuName: 'NVIDIA GeForce RTX 5080',
      vramTotalMiB: 16384,
      vramFreeMiB: 16384,
      ramTotalMiB: 65536,
      os: 'x',
      warnings: []
    }
    mocks.probeMachine
      .mockReset()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve
          })
      )
      .mockResolvedValue(machine)
    const first = listCatalog()
    const forced = listCatalog({ force: true })
    release?.(machine)
    const [, forcedList] = await Promise.all([first, forced])
    expect(mocks.probeMachine).toHaveBeenCalledTimes(2)
    // The forced result is cached: a plain call now reuses it without measuring.
    await listCatalog()
    expect(mocks.probeMachine).toHaveBeenCalledTimes(2)
    expect(forcedList).toBeDefined()
  })

  it('two callers at once share one measurement', async () => {
    const [a, b] = await Promise.all([listCatalog(), listCatalog()])
    expect(mocks.probeMachine).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })

  it("asks again right away while Ollama isn't answering, so starting it shows at once", async () => {
    mocks.listModels.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    await listCatalog()
    mocks.listModels.mockResolvedValue([MINE])
    expect((await rowOf(MINE.name))?.installed).toBe(true)
  })

  it('callers after a change share one new measurement, not the one already under way', async () => {
    const before = listCatalog()
    invalidateOllamaCatalogCache()
    const [second, third] = [listCatalog(), listCatalog()]
    await before
    expect(await second).toBe(await third)
    expect(await second).not.toBe(await before)
    expect(mocks.probeMachine).toHaveBeenCalledTimes(2)
  })

  it('a warm cache never bypasses the disabled check', async () => {
    await listCatalog()
    mocks.assertEnabled.mockImplementation(() => {
      throw new Error('ollama disabled')
    })
    await expect(listCatalog()).rejects.toThrow('ollama disabled')
    expect(mocks.listModels).toHaveBeenCalledTimes(1)
  })

  it('contacts nothing while local models are off', async () => {
    mocks.assertEnabled.mockImplementation(() => {
      throw new Error('ollama disabled')
    })
    await expect(listCatalog()).rejects.toThrow('ollama disabled')
    expect(mocks.listModels).not.toHaveBeenCalled()
  })
})
