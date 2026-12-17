// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMuseModels, ensureModelsForAgent } from '../useMuseModels'

// ---------------------------------------------------------------------------
// useMuseModels — cache guard + installed probe + ensureModelsForAgent
// ---------------------------------------------------------------------------
// `models`/`health` are module-level singletons, so every test resets them.

function mockWindowApi(listModels: ReturnType<typeof vi.fn>): void {
  ;(globalThis as unknown as { window: { api: Record<string, unknown> } }).window = {
    api: {
      museListModels: listModels,
      museIsInstalled: vi.fn().mockResolvedValue(true)
    }
  } as never
}

describe('useMuseModels', () => {
  beforeEach(() => {
    mockWindowApi(
      vi.fn().mockResolvedValue({
        models: [{ key: 'muse-ember-1.1', displayName: 'muse-ember-1.1' }],
        health: { state: 'ok' },
        modes: ['onRequest', 'allowAll']
      })
    )
  })

  afterEach(() => {
    const { models, health, modes } = useMuseModels()
    models.value = []
    health.value = { state: 'ok' }
    modes.value = []
  })

  it('loads the catalog once and applies models, health and modes', async () => {
    const { listModels, models, health, modes } = useMuseModels()
    await listModels()
    expect(models.value.map((m) => m.key)).toEqual(['muse-ember-1.1'])
    expect(health.value.state).toBe('ok')
    expect(modes.value).toEqual(['onRequest', 'allowAll'])
  })

  it('checkInstalled probes main without spawning muse', async () => {
    const probe = vi.fn().mockResolvedValue(true)
    mockWindowApi(vi.fn())
    ;(globalThis as unknown as { window: { api: Record<string, unknown> } }).window.api = {
      museListModels: vi.fn(),
      museIsInstalled: probe
    }
    const { checkInstalled, installed } = useMuseModels()
    await checkInstalled()
    expect(probe).toHaveBeenCalled()
    expect(installed.value).toBe(true)
  })

  it('ensureModelsForAgent loads only for muse- agent ids', async () => {
    const list = vi.fn().mockResolvedValue({
      models: [{ key: 'muse-spark-1.3', displayName: 'Spark 1.3' }],
      health: { state: 'ok' }
    })
    mockWindowApi(list)
    ensureModelsForAgent('claude-opus-5')
    ensureModelsForAgent(null)
    expect(list).not.toHaveBeenCalled()
    ensureModelsForAgent('muse-ember-1.1')
    // The store loads asynchronously; a tick lets the fetch land.
    await new Promise((r) => setTimeout(r, 0))
    expect(list).toHaveBeenCalled()
    expect(useMuseModels().models.value.map((m) => m.key)).toEqual(['muse-spark-1.3'])
  })
})
