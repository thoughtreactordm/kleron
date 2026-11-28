// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, watch } from 'vue'

const h = vi.hoisted(() => ({
  enabled: null as unknown as { value: boolean },
  notify: vi.fn(),
  openSettings: vi.fn(),
  storage: new Map<string, string>()
}))

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => (key === 'antigravity.enabled' ? h.enabled.value : undefined)
  })
}))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: h.notify }))
vi.mock('@renderer/composables/openSettingsAt', () => ({ openSettingsAt: h.openSettings }))

h.enabled = ref(true)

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
      antigravityListModels: mockCatalog(),
      antigravityIsInstalled: vi.fn().mockResolvedValue(true)
    }
    ;(globalThis as unknown as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => h.storage.get(k) ?? null,
      setItem: (k: string, v: string) => h.storage.set(k, v)
    }
    h.enabled.value = true
    h.notify.mockClear()
    h.storage.clear()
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

    // Not straight away: callers re-run on every catalog change, so an
    // immediate retry would loop (one `agy` spawn a second).
    await listModels()
    expect(api).toHaveBeenCalledTimes(1)

    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 31_000)
    try {
      await listModels()
    } finally {
      clock.mockRestore()
    }
    expect(api).toHaveBeenCalledTimes(2)
    expect(models.value).toEqual([{ key: 'live-model', displayName: 'Live Model' }])
  })

  it('does not respawn agy in a loop when an empty degraded read re-fires a watcher', async () => {
    const api = vi.fn().mockResolvedValue({
      models: [],
      health: { state: 'degraded', reason: 'not-signed-in', detail: 'no', retryable: true }
    })
    ;(window as unknown as { api: Record<string, unknown> }).api = { antigravityListModels: api }
    const { listModels, health } = useAntigravityModels()

    // The chat store's `availableAgents` watcher calls this on every health change.
    const stop = watch(health, () => void listModels())
    try {
      await listModels()
      for (let i = 0; i < 5; i++) await nextTick()
    } finally {
      stop()
    }
    expect(api).toHaveBeenCalledTimes(1)

    await listModels(true)
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('does not re-fetch after a degraded result explicitly marked retryable: false (e.g. not-installed)', async () => {
    const api = vi.fn().mockResolvedValue({
      models: [{ key: 'cascade-test', displayName: 'Cascade Test' }],
      health: { state: 'degraded', reason: 'not-installed', retryable: false }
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

  describe('while the antigravity.enabled opt-in is off', () => {
    it('never asks main to probe or discover', async () => {
      h.enabled.value = false
      const { listModels, checkInstalled, installed, models } = useAntigravityModels()

      await checkInstalled()
      await listModels(true)
      expect(window.api.antigravityIsInstalled).not.toHaveBeenCalled()
      expect(window.api.antigravityListModels).not.toHaveBeenCalled()
      expect(installed.value).toBe(false)
      expect(models.value).toEqual([])
    })

    it('drops the catalog when turned off, and probes again when turned on', async () => {
      const { listModels, models, installed } = useAntigravityModels()
      await listModels()
      expect(models.value).toHaveLength(1)

      h.enabled.value = false
      await nextTick()
      expect(models.value).toEqual([])
      expect(installed.value).toBe(false)

      h.enabled.value = true
      await vi.waitFor(() => expect(installed.value).toBe(true))
    })

    it('explains a restored Antigravity selection once per install, with an Open settings action', () => {
      h.enabled.value = false

      ensureModelsForAgent('antigravity:gemini-3-pro')
      ensureModelsForAgent('antigravity:gemini-3-flash')
      expect(window.api.antigravityListModels).not.toHaveBeenCalled()
      expect(h.notify).toHaveBeenCalledTimes(1)

      const action = h.notify.mock.calls[0][0].actions[0]
      action.onClick()
      expect(h.openSettings).toHaveBeenCalledWith({ query: 'antigravity.enabled' })

      ensureModelsForAgent('claude-opus')
      expect(h.notify).toHaveBeenCalledTimes(1)
    })
  })
})
