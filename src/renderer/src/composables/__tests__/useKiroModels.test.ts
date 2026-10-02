// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_KIRO_CATALOG, type KiroCatalogResult } from '@shared/kiroCatalog'
import { ensureKiroModelsForAgent, useKiroModels } from '../useKiroModels'

// ---------------------------------------------------------------------------
// useKiroModels — cache guard, the Kiro-only restore trigger, failure handling
// ---------------------------------------------------------------------------
// The refs are module-level singletons, so every test resets them.

const OK: KiroCatalogResult = {
  catalog: {
    ...EMPTY_KIRO_CATALOG,
    models: [{ id: 'auto', name: 'Auto', effortLevels: [] }],
    defaultModel: 'auto'
  },
  health: { state: 'ok' }
}

function install(kiroListModels: (force?: boolean) => Promise<KiroCatalogResult>): void {
  ;(globalThis as unknown as { window: { api: Record<string, unknown> } }).window = {
    api: { kiroListModels: vi.fn(kiroListModels), onKiroCatalogChanged: vi.fn() }
  }
}

const api = (): { kiroListModels: ReturnType<typeof vi.fn> } =>
  (globalThis as unknown as { window: { api: { kiroListModels: ReturnType<typeof vi.fn> } } })
    .window.api

describe('useKiroModels', () => {
  afterEach(() => {
    const { catalog, health, loaded, loading } = useKiroModels()
    catalog.value = EMPTY_KIRO_CATALOG
    health.value = { state: 'ok' }
    loaded.value = false
    loading.value = false
  })

  it('asks main once, and again only when forced', async () => {
    install(async () => OK)
    const { listModels, catalog } = useKiroModels()
    await listModels()
    await listModels()
    expect(api().kiroListModels).toHaveBeenCalledTimes(1)
    expect(catalog.value.models).toHaveLength(1)
    await listModels(true)
    expect(api().kiroListModels).toHaveBeenLastCalledWith(true)
  })

  it('asks again after a retryable failure, not after a permanent one', async () => {
    install(async () => ({
      catalog: EMPTY_KIRO_CATALOG,
      health: { state: 'degraded', reason: 'signed-out', retryable: true }
    }))
    const { listModels } = useKiroModels()
    await listModels()
    await listModels()
    expect(api().kiroListModels).toHaveBeenCalledTimes(2)

    install(async () => ({
      catalog: EMPTY_KIRO_CATALOG,
      health: { state: 'degraded', reason: 'not-installed', retryable: false }
    }))
    await listModels()
    await listModels()
    expect(api().kiroListModels).toHaveBeenCalledTimes(1)
  })

  it('loads only for a Kiro selection', async () => {
    install(async () => OK)
    ensureKiroModelsForAgent('claude-sonnet')
    ensureKiroModelsForAgent(null)
    expect(api().kiroListModels).not.toHaveBeenCalled()
    ensureKiroModelsForAgent('kiro:auto')
    expect(api().kiroListModels).toHaveBeenCalledTimes(1)
  })

  it('keeps the last catalog and settles when the IPC call itself fails', async () => {
    install(async () => OK)
    const { listModels, catalog, loading, refreshIfLoaded } = useKiroModels()
    await listModels()
    install(async () => {
      throw new Error('ipc down')
    })
    await listModels(true)
    expect(loading.value).toBe(false)
    expect(catalog.value.models).toHaveLength(1)
    // A capability refresh re-discovers only once Kiro has been used.
    refreshIfLoaded()
    expect(api().kiroListModels).toHaveBeenCalledTimes(2)
  })
})
