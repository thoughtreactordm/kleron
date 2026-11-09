// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AntigravityServerManager,
  DEFAULT_ANTIGRAVITY_MODEL_KEY,
  type AntigravityEndpoint
} from '../AntigravityServerManager'

afterEach(() => vi.restoreAllMocks())

const EP: AntigravityEndpoint = { httpsPort: 1, csrf: 'x', owned: false }

// The server's `ModelDetails.maxTokens` is the CONTEXT WINDOW, while
// `maxTokens` everywhere else in Kleron means the output cap, kept apart from
// a separate `contextWindow`. Mapping one onto the other would hand
// a future consumer a 1,048,576-token "output limit", and the field that
// actually bounds a response was not being read at all. Numbers confirmed
// live 2026-09-15 (cascade-spike/token-limits-probe.md).
describe('AntigravityServerManager.getAvailableModels -- token fields', () => {
  function managerReturning(models: Record<string, unknown>): AntigravityServerManager {
    const manager = new AntigravityServerManager()
    vi.spyOn(manager as unknown as { rpc: () => Promise<unknown> }, 'rpc').mockResolvedValue({
      response: { models }
    })
    return manager
  }

  it('keeps the context window and the output ceiling apart', async () => {
    const manager = managerReturning({
      'gemini-3.8-flash-high': {
        model: 'MODEL_PLACEHOLDER_M318',
        displayName: 'Gemini 3.8 Flash (High)',
        maxTokens: 1_048_576,
        maxOutputTokens: 65_536
      }
    })

    const info = (await manager.getAvailableModels({ httpsPort: 1, csrf: 'x', owned: false })).get(
      'gemini-3.8-flash-high'
    )

    expect(info?.contextWindowTokens).toBe(1_048_576)
    expect(info?.maxOutputTokens).toBe(65_536)
    // The output ceiling must never pick up the context window.
    expect(info?.maxOutputTokens).not.toBe(1_048_576)
  })

  it('leaves both undefined for a model that declares no token fields', async () => {
    // gemini-3.1-flash-image, the one image model in the live catalog.
    const manager = managerReturning({
      'gemini-3.1-flash-image': { model: 'M999', displayName: 'Image' }
    })

    const info = (await manager.getAvailableModels({ httpsPort: 1, csrf: 'x', owned: false })).get(
      'gemini-3.1-flash-image'
    )

    expect(info?.contextWindowTokens).toBeUndefined()
    expect(info?.maxOutputTokens).toBeUndefined()
  })
})

describe('AntigravityServerManager.getUserStatus', () => {
  function managerReturning(rpcResponse: unknown): AntigravityServerManager {
    const manager = new AntigravityServerManager()
    vi.spyOn(manager as unknown as { rpc: () => Promise<unknown> }, 'rpc').mockResolvedValue(
      rpcResponse
    )
    return manager
  }

  it('returns the raw userStatus payload from the RPC response (used by the usage meter)', async () => {
    const manager = managerReturning({
      userStatus: { email: 'user@example.com', cascadeModelConfigData: {} }
    })

    await expect(manager.getUserStatus(EP)).resolves.toEqual({
      email: 'user@example.com',
      cascadeModelConfigData: {}
    })
  })

  it('returns an empty object when the RPC response carries no userStatus field', async () => {
    const manager = managerReturning({})

    await expect(manager.getUserStatus(EP)).resolves.toEqual({})
  })
})

describe('AntigravityServerManager.resolveModelEnum', () => {
  function managerReturning(models: Record<string, unknown>): {
    manager: AntigravityServerManager
    rpc: ReturnType<typeof vi.spyOn>
  } {
    const manager = new AntigravityServerManager()
    const rpc = vi
      .spyOn(manager as unknown as { rpc: () => Promise<unknown> }, 'rpc')
      .mockResolvedValue({ response: { models } })
    return { manager, rpc }
  }

  const CATALOG = {
    'gemini-3-flash-agent': {
      model: 'MODEL_PLACEHOLDER_M1',
      displayName: 'Gemini 3.5 Flash (High)'
    }
  }

  it('resolves a stable key to the server-assigned enum', async () => {
    const { manager } = managerReturning(CATALOG)

    await expect(manager.resolveModelEnum('gemini-3-flash-agent', EP)).resolves.toBe(
      'MODEL_PLACEHOLDER_M1'
    )
  })

  it('falls back to a case-insensitive displayName match when the key does not hit', async () => {
    const { manager } = managerReturning(CATALOG)

    await expect(manager.resolveModelEnum('GEMINI 3.5 FLASH (HIGH)', EP)).resolves.toBe(
      'MODEL_PLACEHOLDER_M1'
    )
  })

  it('caches a resolved enum, so a second lookup does not re-issue GetAvailableModels', async () => {
    const { manager, rpc } = managerReturning(CATALOG)

    await manager.resolveModelEnum('gemini-3-flash-agent', EP)
    await manager.resolveModelEnum('gemini-3-flash-agent', EP)

    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('throws a helpful error listing the available keys when nothing matches', async () => {
    const { manager } = managerReturning(CATALOG)

    await expect(manager.resolveModelEnum('not-a-real-model', EP)).rejects.toThrow(
      /gemini-3-flash-agent/
    )
  })

  describe('falling back to the default model when the requested key has aged out', () => {
    const CATALOG_WITH_DEFAULT = {
      ...CATALOG,
      [DEFAULT_ANTIGRAVITY_MODEL_KEY]: {
        model: 'MODEL_PLACEHOLDER_DEFAULT',
        displayName: 'Gemini 3.8 Flash (High)'
      }
    }

    it('falls back once to the default key and warns, instead of throwing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { manager } = managerReturning(CATALOG_WITH_DEFAULT)

      await expect(manager.resolveModelEnum('gemini-3.7-flash-tiered', EP)).resolves.toBe(
        'MODEL_PLACEHOLDER_DEFAULT'
      )
      expect(warn).toHaveBeenCalledTimes(1)
      const [line] = warn.mock.calls[0]
      expect(line).toMatch(/gemini-3.7-flash-tiered/)
      expect(line).toMatch(new RegExp(DEFAULT_ANTIGRAVITY_MODEL_KEY))
    })

    it('never caches the fallback: the next lookup re-reads the catalog and warns again (WS21-15)', async () => {
      const { manager, rpc } = managerReturning(CATALOG_WITH_DEFAULT)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      await manager.resolveModelEnum('gemini-3.7-flash-tiered', EP)
      await manager.resolveModelEnum('gemini-3.7-flash-tiered', EP)

      expect(rpc).toHaveBeenCalledTimes(2)
      expect(warn).toHaveBeenCalledTimes(2)
    })

    it('still throws, naming both keys, when the default is also missing from the catalog', async () => {
      const { manager } = managerReturning(CATALOG)

      await expect(manager.resolveModelEnum('not-a-real-model', EP)).rejects.toThrow(
        new RegExp(DEFAULT_ANTIGRAVITY_MODEL_KEY)
      )
    })

    describe('with fallback: false (the delegate runner)', () => {
      it('throws on a miss, listing the available keys, and does not warn', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { manager } = managerReturning(CATALOG_WITH_DEFAULT)

        await expect(manager.resolveModelEnum('argon-4', EP, { fallback: false })).rejects.toThrow(
          /argon-4 not found; available keys: gemini-3-flash-agent, gemini-3.8/
        )
        expect(warn).not.toHaveBeenCalled()
      })

      it('does not mention the default as "also unavailable" — it was never tried', async () => {
        const { manager } = managerReturning(CATALOG_WITH_DEFAULT)

        await expect(
          manager.resolveModelEnum('argon-4', EP, { fallback: false })
        ).rejects.not.toThrow(/also unavailable/)
      })

      it('shares the shared instance safely: a chat fallback leaves nothing a strict lookup could inherit', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { manager } = managerReturning(CATALOG_WITH_DEFAULT)

        await manager.resolveModelEnum('argon-4', EP) // the composer path, falls back
        await expect(manager.resolveModelEnum('argon-4', EP, { fallback: false })).rejects.toThrow(
          /not found/
        )
      })

      it('still resolves and caches a real key', async () => {
        const { manager, rpc } = managerReturning(CATALOG_WITH_DEFAULT)

        await expect(
          manager.resolveModelEnum('gemini-3-flash-agent', EP, { fallback: false })
        ).resolves.toBe('MODEL_PLACEHOLDER_M1')
        await manager.resolveModelEnum('gemini-3-flash-agent', EP, { fallback: false })
        expect(rpc).toHaveBeenCalledTimes(1)
      })
    })
  })
})

describe('AntigravityServerManager.cachedCatalog', () => {
  it('is null before any fetch and the fetched models after, without an RPC', async () => {
    const manager = new AntigravityServerManager()
    const rpc = vi
      .spyOn(manager as unknown as { rpc: () => Promise<unknown> }, 'rpc')
      .mockResolvedValue({
        response: { models: { 'gemini-3-flash-agent': { model: 'M1', displayName: 'Flash' } } }
      })

    expect(manager.cachedCatalog()).toBeNull()
    await manager.getAvailableModels(EP)
    expect(manager.cachedCatalog()).toEqual([
      expect.objectContaining({ key: 'gemini-3-flash-agent', enum: 'M1', displayName: 'Flash' })
    ])
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})
