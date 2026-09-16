// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAntigravityModels } from '../useAntigravityModels'

// ---------------------------------------------------------------------------
// useAntigravityModels — cache guard + the shared ensureModelsLoaded() trigger
// ---------------------------------------------------------------------------
// `models`/`health`/`loading` are module-level singletons, so every test here
// resets them — a leak would silently mask the very "already loaded" guard
// this file exists to verify.

function mockCatalog(): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue({
    models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
    health: { state: 'ok' }
  })
}

describe('useAntigravityModels', () => {
  beforeEach(() => {
    ;(globalThis as unknown as { window: { api: Record<string, unknown> } }).window.api = {
      antigravityListModels: mockCatalog()
    }
  })

  afterEach(() => {
    useAntigravityModels().models.value = []
  })

  it('fetches once and skips a second listModels() call while a catalog is already loaded', async () => {
    const { listModels, models } = useAntigravityModels()

    await listModels()
    expect(models.value).toHaveLength(1)
    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)

    await listModels()
    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)
  })

  it('force re-fetches even when a catalog is already loaded', async () => {
    const { listModels } = useAntigravityModels()

    await listModels()
    await listModels(true)

    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(2)
  })

  it('ensureModelsLoaded() triggers the same lazy, non-forced fetch every picker used to hand-roll', async () => {
    const { ensureModelsLoaded, models } = useAntigravityModels()

    ensureModelsLoaded()
    await vi.waitFor(() => expect(models.value).toHaveLength(1))
    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)

    // A second call site opening right after must not re-fetch.
    ensureModelsLoaded()
    await Promise.resolve()
    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)
  })
})
