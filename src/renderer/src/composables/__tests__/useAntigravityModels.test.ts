// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAntigravityModels, ensureModelsForAgent } from '../useAntigravityModels'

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
    const { models, health } = useAntigravityModels()
    models.value = []
    health.value = { state: 'ok' }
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

  it('ensureModelsForAgent() loads only for Antigravity agents', async () => {
    const { models } = useAntigravityModels()

    ensureModelsForAgent('claude-opus')
    ensureModelsForAgent(undefined)
    ensureModelsForAgent(null)
    expect(window.api.antigravityListModels).not.toHaveBeenCalled()

    ensureModelsForAgent('antigravity:x')
    await vi.waitFor(() => expect(models.value).toHaveLength(1))
    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)
  })

  // ── Cache authoritativeness (the bug: a failed discovery used to poison the ──
  // module-level cache forever, so the picker stayed stuck on the seed list
  // plus a stale "could not reach the language server" banner even after the
  // Antigravity IDE was reopened and healthy again) ──────────────────────────

  it('does not re-fetch after a healthy (state: ok) result', async () => {
    ;(window as unknown as { api: Record<string, unknown> }).api = {
      antigravityListModels: vi.fn().mockResolvedValue({
        models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
        health: { state: 'ok' }
      })
    }
    const { listModels } = useAntigravityModels()

    await listModels()
    await listModels()

    expect(window.api.antigravityListModels).toHaveBeenCalledTimes(1)
  })

  it('re-fetches after a degraded result that is retryable (e.g. not-running), since the cause may no longer hold', async () => {
    const api = vi
      .fn()
      .mockResolvedValueOnce({
        models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
        health: { state: 'degraded', reason: 'not-running', retryable: true }
      })
      .mockResolvedValueOnce({
        models: [{ key: 'live-model', displayName: 'Live Model' }],
        health: { state: 'ok' }
      })
    ;(window as unknown as { api: Record<string, unknown> }).api = { antigravityListModels: api }
    const { listModels, models, health } = useAntigravityModels()

    await listModels()
    expect(health.value).toMatchObject({ reason: 'not-running', retryable: true })

    await listModels()
    expect(api).toHaveBeenCalledTimes(2)
    expect(models.value).toEqual([{ key: 'live-model', displayName: 'Live Model' }])
  })

  it('does not re-fetch after a degraded result explicitly marked retryable: false (e.g. seed-fallback)', async () => {
    const api = vi.fn().mockResolvedValue({
      models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
      health: { state: 'degraded', reason: 'seed-fallback', retryable: false }
    })
    ;(window as unknown as { api: Record<string, unknown> }).api = { antigravityListModels: api }
    const { listModels } = useAntigravityModels()

    await listModels()
    await listModels()

    expect(api).toHaveBeenCalledTimes(1)
  })

  it('de-dupes concurrent listModels() calls onto a single in-flight fetch', async () => {
    let resolveFetch!: (value: unknown) => void
    const api = vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )
    ;(window as unknown as { api: Record<string, unknown> }).api = { antigravityListModels: api }
    const { listModels, models } = useAntigravityModels()

    const first = listModels()
    const second = listModels()
    resolveFetch({
      models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
      health: { state: 'ok' }
    })
    await Promise.all([first, second])

    expect(api).toHaveBeenCalledTimes(1)
    expect(models.value).toHaveLength(1)
  })
})
