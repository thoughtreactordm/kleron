import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../../security/auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

import type { CatalogEntry } from '../../../shared/catalog/types'
import { currentDisk, diskLimitsApply, inspectPull, type PullGateDeps } from '../ollamaPullGate'
import { ollamaLedger } from '../OllamaLedgerService'

const GIB = 1024 ** 3
const REMOTE = 'http://10.0.0.2:11434'
const LOCAL = 'http://localhost:11434'
const MINE = { name: 'mine:7b', size: 6 * GIB, digest: 'd' }

const unpinned: CatalogEntry = {
  id: 'new:9b',
  tier: 'official-library',
  sizeBytes: 5 * GIB,
  quant: 'Q4_K_M',
  contextLength: 8192,
  paramsB: 9,
  capabilities: { vision: false, tools: true, thinking: false },
  sourceUrl: 'https://ollama.com/library/new',
  measured: []
}

const freeBytes = vi.fn(async () => 900 * GIB)
let dir: string
let budgetMiB: number

function depsFor(baseUrl: string): PullGateDeps {
  return {
    baseUrl,
    models: async () => [MINE],
    daemonVersion: async () => '0.35.0',
    freeBytes,
    limits: () => ({ budgetMiB, reserveMiB: 5120 }),
    catalogEntry: () => unpinned,
    pendingBytes: () => 0
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pull-gate-'))
  budgetMiB = 10240
  freeBytes.mockClear()
  ollamaLedger.open(dir, () => REMOTE)
  ollamaLedger.put(
    {
      model: MINE.name,
      trust: 'tools',
      tier: 'official-library',
      digest: 'd',
      flags: [],
      notes: [],
      pulledAt: 'x'
    },
    REMOTE
  )
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('disk limits on another machine', () => {
  it('holds the models Kleron fetched there to the budget, without reading the local disk', async () => {
    const deps = depsFor(REMOTE)
    const over = await currentDisk(deps, [MINE], 5 * GIB)
    expect(over).toMatchObject({ ok: false, code: 'OVER_BUDGET', managedBytes: 6 * GIB })
    expect(over.evictable).toEqual([{ model: MINE.name, sizeBytes: 6 * GIB }])
    expect(await currentDisk(deps, [MINE], 4 * GIB)).toMatchObject({ ok: true, maxBytes: 4 * GIB })
    expect(freeBytes).not.toHaveBeenCalled()
  })

  it('refuses a download over the budget', async () => {
    const pull = await inspectPull('new:9b', 'user', depsFor(REMOTE), false)
    expect(pull).toMatchObject({ diskApplies: true, decision: { effect: 'deny' } })
  })

  it('has no limits without a budget', async () => {
    budgetMiB = 0
    expect(diskLimitsApply(depsFor(REMOTE))).toBe(false)
    expect(diskLimitsApply(depsFor(LOCAL))).toBe(true)
    expect((await currentDisk(depsFor(REMOTE), [MINE], 900 * GIB)).ok).toBe(true)
  })
})

describe('a listed model without a digest', () => {
  it('is no up-to-date copy, so its disk check still counts', async () => {
    const pull = await inspectPull('new:9b', 'user', depsFor(LOCAL), false)
    expect(pull).toMatchObject({ diskApplies: true, expectedBytes: 5 * GIB })
    expect(pull).not.toHaveProperty('expectedDigest')
  })
})
