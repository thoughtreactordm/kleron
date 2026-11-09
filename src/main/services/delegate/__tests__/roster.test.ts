// Covers the roster's Antigravity branch (live-catalog eligibility, the gap
// behind WS21-15: `antigravity:argon-4` used to pass as runnable and then run
// on the default model), the explicit-id pre-flight `delegateAvailability`,
// and the cache-only `knownDelegateIds` behind the tool description.
// Electron-bound neighbours are mocked; AntigravityServerManager is real
// (electron-free) with its statics spied, so `matchModelInCatalog` is the
// production matcher.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AntigravityServerManager,
  type AntigravityModelInfo
} from '../../../adapters/antigravity/AntigravityServerManager'

const {
  listModels,
  probeModel,
  cachedModelNames,
  resolveProvider,
  detectCapabilities,
  cachedCapabilities
} = vi.hoisted(() => ({
  listModels: vi.fn(),
  probeModel: vi.fn(),
  cachedModelNames: vi.fn(),
  resolveProvider: vi.fn(),
  detectCapabilities: vi.fn(),
  cachedCapabilities: vi.fn()
}))

vi.mock('../../OllamaService', () => ({
  ollamaService: { listModels, probeModel, cachedModelNames }
}))
vi.mock('../../../adapters/http-agentic/providers/resolve', () => ({ resolveProvider }))
vi.mock('../../CapabilityService', () => ({ detectCapabilities, cachedCapabilities }))
vi.mock('../../decision', () => ({ getDecisionService: () => ({ decide: vi.fn() }) }))
vi.mock('../../../adapters/antigravity/serverConfig', () => ({
  applyAntigravityServerConfig: vi.fn()
}))

import { delegateAvailability, knownDelegateIds, ladderRoster } from '../roster'

function entry(
  key: string,
  displayName: string,
  contextWindowTokens?: number
): AntigravityModelInfo {
  return {
    key,
    enum: `MODEL_${key.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`,
    displayName,
    contextWindowTokens
  }
}

const ARGON = entry('gemini-4-argon-medium', 'Gemini 4 Argon (Medium)', 1_048_576)
const FLASH = entry('gemini-3.8-flash-high', 'Gemini 3.8 Flash (High)', 1_048_576)
const CATALOG = new Map([ARGON, FLASH].map((m) => [m.key, m]))

const EP = { httpsPort: 1, csrf: 'x', owned: false }

/** A running server whose catalog RPC yields `catalog`, or rejects when null. */
function fakeServer(catalog: Map<string, AntigravityModelInfo> | null): AntigravityServerManager {
  const server = new AntigravityServerManager()
  vi.spyOn(server, 'currentEndpoint').mockReturnValue(EP)
  vi.spyOn(server, 'getAvailableModels').mockImplementation(() =>
    catalog ? Promise.resolve(catalog) : Promise.reject(new Error('discovery failed'))
  )
  if (catalog) {
    vi.spyOn(server, 'cachedCatalog').mockReturnValue([...catalog.values()])
  }
  return server
}

beforeEach(() => {
  detectCapabilities.mockResolvedValue({
    'cli.claude': { available: true },
    'cli.codex': { available: false },
    'cli.cursor': { available: false }
  })
  cachedCapabilities.mockReturnValue(null)
  listModels.mockResolvedValue([{ name: 'qwen3:8b', size: 1, modified_at: '' }])
  probeModel.mockResolvedValue({ tools: true, vision: false, contextLength: 32_000 })
  cachedModelNames.mockReturnValue(null)
  resolveProvider.mockImplementation(() => {
    throw new Error('no key')
  })
  vi.spyOn(AntigravityServerManager, 'isInstalled').mockReturnValue(true)
  vi.spyOn(AntigravityServerManager, 'shared').mockReturnValue(fakeServer(CATALOG))
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('ladderRoster — antigravity', () => {
  it('a catalog key is runnable, with the catalog context window', async () => {
    const [row] = await ladderRoster(['antigravity:gemini-4-argon-medium'])
    expect(row).toEqual({
      id: 'antigravity:gemini-4-argon-medium',
      runnable: true,
      tools: true,
      contextLength: 1_048_576
    })
  })

  it('a display name matches too, case-insensitively, like the chat composer', async () => {
    const [row] = await ladderRoster(['antigravity:gemini 4 argon (medium)'])
    expect(row.runnable).toBe(true)
  })

  it('a key the live catalog does not list is NOT runnable (WS21-15)', async () => {
    const [row] = await ladderRoster(['antigravity:argon-4'])
    expect(row).toEqual({
      id: 'antigravity:argon-4',
      runnable: false,
      reason: 'not in the catalog'
    })
  })

  it('without the IDE installed, the reason says so and the server is never touched', async () => {
    vi.mocked(AntigravityServerManager.isInstalled).mockReturnValue(false)
    const [row] = await ladderRoster(['antigravity:gemini-4-argon-medium'])
    expect(row).toEqual({
      id: 'antigravity:gemini-4-argon-medium',
      runnable: false,
      reason: 'Antigravity is not installed'
    })
    expect(AntigravityServerManager.shared).not.toHaveBeenCalled()
  })

  it('a failed discovery lets the id through, as a keyed HTTP catalog that will not load does', async () => {
    vi.mocked(AntigravityServerManager.shared).mockReturnValue(fakeServer(null))
    const [row] = await ladderRoster(['antigravity:gemini-4-argon-medium'])
    expect(row).toEqual({ id: 'antigravity:gemini-4-argon-medium', runnable: true })
  })

  it('never spawns the server: with no endpoint and nothing cached the id passes and the strict runner decides', async () => {
    const server = fakeServer(null)
    vi.mocked(server.currentEndpoint).mockReturnValue(null)
    vi.mocked(AntigravityServerManager.shared).mockReturnValue(server)
    const [row] = await ladderRoster(['antigravity:argon-4'])
    expect(row).toEqual({ id: 'antigravity:argon-4', runnable: true })
    expect(server.getAvailableModels).not.toHaveBeenCalled()
  })

  it('never spawns the server: with no endpoint but a catalog cached this session, the cache decides', async () => {
    const server = fakeServer(CATALOG)
    vi.mocked(server.currentEndpoint).mockReturnValue(null)
    vi.mocked(AntigravityServerManager.shared).mockReturnValue(server)
    const rows = await ladderRoster(['antigravity:argon-4', 'antigravity:gemini-4-argon-medium'])
    expect(rows[0]).toEqual({
      id: 'antigravity:argon-4',
      runnable: false,
      reason: 'not in the catalog'
    })
    expect(rows[1].runnable).toBe(true)
    expect(server.getAvailableModels).not.toHaveBeenCalled()
  })

  it('does not load the catalog when no id is an Antigravity one', async () => {
    await ladderRoster(['claude:haiku', 'ollama:qwen3:8b'])
    expect(AntigravityServerManager.shared).not.toHaveBeenCalled()
  })
})

describe('delegateAvailability', () => {
  it('ok for an id the brand can run', async () => {
    await expect(delegateAvailability('antigravity:gemini-4-argon-medium')).resolves.toEqual({
      ok: true
    })
  })

  it('an Antigravity miss lists every catalog key with its display name', async () => {
    await expect(delegateAvailability('antigravity:argon-4')).resolves.toEqual({
      ok: false,
      reason: 'not in the catalog',
      available: [
        { id: 'antigravity:gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
        { id: 'antigravity:gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' }
      ]
    })
  })

  it('an Ollama miss lists the installed models', async () => {
    await expect(delegateAvailability('ollama:llama4')).resolves.toEqual({
      ok: false,
      reason: 'not installed',
      available: [{ id: 'ollama:qwen3:8b' }]
    })
  })

  it('a keyed HTTP miss lists the loaded catalog with labels', async () => {
    resolveProvider.mockReturnValue({
      listModels: async () => [{ id: 'qwen/qwen3-coder', label: 'Qwen3 Coder', tools: true }]
    })
    await expect(delegateAvailability('openrouter:qwen/qwen4')).resolves.toEqual({
      ok: false,
      reason: 'not in the catalog',
      available: [{ id: 'openrouter:qwen/qwen3-coder', label: 'Qwen3 Coder' }]
    })
  })

  it('a CLI brand only reports the CLI, never a list: the CLI validates the model itself', async () => {
    await expect(delegateAvailability('codex:gpt-5.5')).resolves.toEqual({
      ok: false,
      reason: 'codex CLI not installed'
    })
    await expect(delegateAvailability('claude:haiku')).resolves.toEqual({ ok: true })
  })

  it('a malformed id throws, like every other id entry point', async () => {
    await expect(delegateAvailability('nope')).rejects.toThrow(/must be "<brand>:<model>"/)
  })

  it('a non-CLI id never runs CLI detection', async () => {
    await delegateAvailability('antigravity:gemini-4-argon-medium')
    expect(detectCapabilities).not.toHaveBeenCalled()
    await delegateAvailability('codex:gpt-5.5')
    expect(detectCapabilities).toHaveBeenCalledTimes(1)
  })
})

describe('knownDelegateIds', () => {
  it('reads only caches: the Antigravity catalog as last fetched, Ollama as last listed', () => {
    cachedModelNames.mockReturnValue(['qwen3:8b'])
    const known = knownDelegateIds()
    expect(known).toContainEqual({
      brand: 'antigravity',
      source: 'catalog',
      ids: [
        { id: 'antigravity:gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
        { id: 'antigravity:gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' }
      ]
    })
    expect(known).toContainEqual({
      brand: 'ollama',
      source: 'catalog',
      ids: [{ id: 'ollama:qwen3:8b' }]
    })
    expect(listModels).not.toHaveBeenCalled()
  })

  it('a catalog not loaded yet is an empty list, so the description says a list exists', () => {
    const server = new AntigravityServerManager()
    vi.mocked(AntigravityServerManager.shared).mockReturnValue(server)
    const known = knownDelegateIds()
    expect(known).toContainEqual({ brand: 'antigravity', source: 'catalog', ids: [] })
    expect(known).toContainEqual({ brand: 'ollama', source: 'catalog', ids: [] })
  })

  it('a loaded but empty catalog is omitted: nothing to run is not "not loaded yet"', () => {
    const server = new AntigravityServerManager()
    vi.spyOn(server, 'cachedCatalog').mockReturnValue([])
    vi.mocked(AntigravityServerManager.shared).mockReturnValue(server)
    cachedModelNames.mockReturnValue([])
    const known = knownDelegateIds()
    expect(known.find((k) => k.brand === 'antigravity')).toBeUndefined()
    expect(known.find((k) => k.brand === 'ollama')).toBeUndefined()
  })

  it('omits Antigravity when the IDE is not installed', () => {
    vi.mocked(AntigravityServerManager.isInstalled).mockReturnValue(false)
    expect(knownDelegateIds().find((k) => k.brand === 'antigravity')).toBeUndefined()
  })

  it('keyed HTTP brands advertise their featured subset only once a key is set', () => {
    expect(knownDelegateIds().find((k) => k.brand === 'openrouter')).toBeUndefined()
    resolveProvider.mockReturnValue({ listModels: async () => [] })
    const openrouter = knownDelegateIds().find((k) => k.brand === 'openrouter')
    expect(openrouter?.source).toBe('featured')
    expect(openrouter?.ids.length).toBeGreaterThan(0)
    expect(openrouter?.ids.every((m) => m.id.startsWith('openrouter:'))).toBe(true)
  })

  it('Claude lists its CLI aliases; Codex and Cursor have no list', () => {
    const known = knownDelegateIds()
    expect(known).toContainEqual({
      brand: 'claude',
      source: 'aliases',
      ids: [{ id: 'claude:haiku' }, { id: 'claude:sonnet' }, { id: 'claude:opus' }]
    })
    expect(known).toContainEqual({ brand: 'codex', source: 'none', ids: [] })
    expect(known).toContainEqual({ brand: 'cursor', source: 'none', ids: [] })
  })

  it('omits a CLI brand once detection has found its CLI missing, without probing', () => {
    cachedCapabilities.mockReturnValue({
      'cli.claude': { available: true },
      'cli.codex': { available: false },
      'cli.cursor': { available: false }
    })
    const brands = knownDelegateIds().map((k) => k.brand)
    expect(brands).toContain('claude')
    expect(brands).not.toContain('codex')
    expect(brands).not.toContain('cursor')
    expect(detectCapabilities).not.toHaveBeenCalled()
  })
})
