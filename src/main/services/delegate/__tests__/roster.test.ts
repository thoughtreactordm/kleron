// Covers the roster's runnable status, the explicit-id pre-flight
// `delegateAvailability`, the cache-only `knownDelegateIds` behind the tool
// description, and Antigravity: without a Gemini API key or Vertex sign-in
// no `antigravity:*` id is ever runnable or advertised (WS40-1); with one, ids
// come from the key session's catalog (WS40-3). The Cascade server is never
// touched either way.
// Electron-bound neighbours are mocked; AntigravityServerManager's statics are
// spied so a regression that reads its catalog again shows up as a call.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AntigravityServerManager } from '../../../adapters/antigravity/AntigravityServerManager'
import { ANTIGRAVITY_DELEGATE_NOTE } from '../delegateId'
import { AgyStartError, type AgyApiSignIn } from '../../../adapters/antigravity/agyAcp'
import { resetAgyCatalogCache } from '../../../adapters/antigravity/agyCatalog'

const {
  listModels,
  probeModel,
  cachedModelNames,
  resolveProvider,
  detectCapabilities,
  cachedCapabilities,
  agyApiSignIn,
  loadAgyCatalog
} = vi.hoisted(() => ({
  agyApiSignIn: vi.fn(),
  loadAgyCatalog: vi.fn(),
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
vi.mock('../../../adapters/antigravity/agyApiAuth', () => ({ agyApiSignIn }))
vi.mock('../../../adapters/antigravity/agyCatalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../adapters/antigravity/agyCatalog')>()),
  loadAgyCatalog
}))
import { delegateAvailability, knownDelegateIds, ladderRoster } from '../roster'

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
  vi.spyOn(AntigravityServerManager, 'shared')
  agyApiSignIn.mockReturnValue(null)
  loadAgyCatalog.mockRejectedValue(new Error('loadAgyCatalog not stubbed'))
  resetAgyCatalogCache()
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('Antigravity without a Gemini API key or Vertex is excluded from delegates (WS40-1)', () => {
  it('a ladder row is never runnable and says delegates need a Gemini key or Vertex', async () => {
    const [row] = await ladderRoster(['antigravity:gemini-4-argon-medium'])
    expect(row).toEqual({
      id: 'antigravity:gemini-4-argon-medium',
      runnable: false,
      reason: ANTIGRAVITY_DELEGATE_NOTE
    })
  })

  it('other ladder rows still resolve beside an Antigravity one', async () => {
    const rows = await ladderRoster(['antigravity:gemini-4-argon-medium', 'ollama:qwen3:8b'])
    expect(rows[0].runnable).toBe(false)
    expect(rows[1]).toEqual({
      id: 'ollama:qwen3:8b',
      runnable: true,
      tools: true,
      contextLength: 32_000
    })
  })

  it('an explicit id is refused with the full remedy', async () => {
    await expect(delegateAvailability('antigravity:gemini-4-argon-medium')).rejects.toThrow(
      /Gemini API key or Vertex/
    )
  })

  it('is never advertised in the tool description', () => {
    expect(knownDelegateIds().map((k) => k.brand)).not.toContain('antigravity')
  })

  it('never reads the Cascade server or its catalog', async () => {
    await ladderRoster(['antigravity:gemini-4-argon-medium'])
    await delegateAvailability('antigravity:x').catch(() => undefined)
    knownDelegateIds()
    expect(AntigravityServerManager.isInstalled).not.toHaveBeenCalled()
    expect(AntigravityServerManager.shared).not.toHaveBeenCalled()
    expect(loadAgyCatalog).not.toHaveBeenCalled()
  })
})

describe('Antigravity on a Gemini API key (WS40-3)', () => {
  const KEY: AgyApiSignIn = { kind: 'api-key', apiKey: 'AIza-test-key-0001' }
  const KEY_SESSION = {
    sessionId: 's1',
    models: {
      availableModels: [
        { modelId: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' },
        { modelId: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' }
      ]
    }
  }

  beforeEach(async () => {
    agyApiSignIn.mockReturnValue(KEY)
    const { recordAgyCatalog } = await vi.importActual<
      typeof import('../../../adapters/antigravity/agyCatalog')
    >('../../../adapters/antigravity/agyCatalog')
    loadAgyCatalog.mockImplementation(async (signIn: AgyApiSignIn) =>
      recordAgyCatalog(signIn, KEY_SESSION, 1_048_576)
    )
  })

  it('a listed model is runnable with tools and the session window, and no price', async () => {
    const [row] = await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    expect(row).toEqual({
      id: 'antigravity:gemini-3.1-pro-low',
      runnable: true,
      tools: true,
      contextLength: 1_048_576
    })
  })

  it("a model the key's catalog doesn't list is not runnable, and the pre-flight names the real ids", async () => {
    const [row] = await ladderRoster(['antigravity:claude-opus-5-5-high'])
    expect(row.runnable).toBe(false)
    await expect(delegateAvailability('antigravity:claude-opus-5-5-high')).resolves.toEqual({
      ok: false,
      reason: 'not in the Gemini catalog',
      available: [
        { id: 'antigravity:gemini-3.1-pro-low', label: 'Gemini 3.1 Pro (Low)' },
        { id: 'antigravity:gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' }
      ]
    })
  })

  it('reads the catalog once, then serves it from the cache', async () => {
    await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    await ladderRoster(['antigravity:gemini-3.8-flash-high'])
    expect(loadAgyCatalog).toHaveBeenCalledTimes(1)
  })

  it('a sign-in that fell back to a subscription is not runnable, with the reason', async () => {
    loadAgyCatalog.mockRejectedValue(
      new AgyStartError('agy started this session on your Google subscription', 'subscription')
    )
    const [row] = await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    expect(row).toMatchObject({ runnable: false, reason: expect.stringMatching(/subscription/) })
  })

  it('without agy installed, rows say so', async () => {
    loadAgyCatalog.mockRejectedValue(new AgyStartError("Couldn't launch `agy`", 'not-installed'))
    const [row] = await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    expect(row).toEqual({
      id: 'antigravity:gemini-3.1-pro-low',
      runnable: false,
      reason: 'agy CLI not installed'
    })
  })

  it('is advertised from the cached catalog only while the sign-in is set', async () => {
    expect(knownDelegateIds()).toContainEqual({ brand: 'antigravity', source: 'catalog', ids: [] })
    await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    expect(knownDelegateIds().find((k) => k.brand === 'antigravity')?.ids).toHaveLength(2)
    agyApiSignIn.mockReturnValue(null)
    expect(knownDelegateIds().map((k) => k.brand)).not.toContain('antigravity')
  })

  it('never touches the Cascade server', async () => {
    await ladderRoster(['antigravity:gemini-3.1-pro-low'])
    expect(AntigravityServerManager.isInstalled).not.toHaveBeenCalled()
    expect(AntigravityServerManager.shared).not.toHaveBeenCalled()
  })
})

describe('delegateAvailability', () => {
  it('ok for an id the brand can run', async () => {
    await expect(delegateAvailability('ollama:qwen3:8b')).resolves.toEqual({ ok: true })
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
    await delegateAvailability('ollama:qwen3:8b')
    expect(detectCapabilities).not.toHaveBeenCalled()
    await delegateAvailability('codex:gpt-5.5')
    expect(detectCapabilities).toHaveBeenCalledTimes(1)
  })
})

describe('knownDelegateIds', () => {
  it('reads only caches: Ollama as last listed', () => {
    cachedModelNames.mockReturnValue(['qwen3:8b'])
    const known = knownDelegateIds()
    expect(known).toContainEqual({
      brand: 'ollama',
      source: 'catalog',
      ids: [{ id: 'ollama:qwen3:8b' }]
    })
    expect(listModels).not.toHaveBeenCalled()
  })

  it('a catalog not loaded yet is an empty list, so the description says a list exists', () => {
    const known = knownDelegateIds()
    expect(known).toContainEqual({ brand: 'ollama', source: 'catalog', ids: [] })
  })

  it('a loaded but empty catalog is omitted: nothing to run is not "not loaded yet"', () => {
    cachedModelNames.mockReturnValue([])
    expect(knownDelegateIds().find((k) => k.brand === 'ollama')).toBeUndefined()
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
