// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { AntigravityServerManager, type AntigravityEndpoint } from '../AntigravityServerManager'

const EP: AntigravityEndpoint = { httpsPort: 1, csrf: 'x', owned: false }

// The server's `ModelDetails.maxTokens` is the CONTEXT WINDOW, while
// `maxTokens` everywhere else in Nimbalyst means the output cap -- see
// `ModelDefinition` in modelConstants.ts, which carries `maxTokens: 8192`
// alongside a separate `contextWindow`. Mapping one onto the other would hand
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
})
