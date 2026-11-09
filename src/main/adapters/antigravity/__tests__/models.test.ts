// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AntigravityServerManager,
  AntigravityVersionGateError,
  type AntigravityEndpoint,
  type AntigravityModelInfo
} from '../AntigravityServerManager'
import {
  DEFAULT_GEMINI_MODEL_KEY,
  SEED_GEMINI_MODELS,
  bareGeminiModelKey,
  discoverGeminiCatalog,
  entitledModelEnums,
  selectGeminiModels,
  vendorFromApiProvider
} from '../models'

afterEach(() => vi.restoreAllMocks())

// ── selectGeminiModels ──────────────────────────────────────────────────────

function googleModel(
  key: string,
  enumName: string,
  displayName: string,
  extra: Partial<AntigravityModelInfo> = {}
): [string, AntigravityModelInfo] {
  return [
    key,
    { key, enum: enumName, displayName, apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', ...extra }
  ]
}

describe('selectGeminiModels', () => {
  it('keeps non-Google entries and derives vendor from apiProvider', () => {
    const catalog = new Map<string, AntigravityModelInfo>([
      googleModel('gemini-a', 'MODEL_A', 'Gemini A'),
      [
        'claude-opus-5-5-high',
        {
          key: 'claude-opus-5-5-high',
          enum: 'MODEL_CLAUDE_OPUS',
          displayName: 'Claude Opus 5.5 (High)',
          apiProvider: 'API_PROVIDER_ANTHROPIC'
        }
      ],
      [
        'gpt-oss-120b-medium',
        {
          key: 'gpt-oss-120b-medium',
          enum: 'MODEL_GPT_OSS',
          displayName: 'GPT-OSS 120B (Medium)',
          apiProvider: 'API_PROVIDER_OPENAI'
        }
      ],
      ['custom-y', { key: 'custom-y', enum: 'MODEL_Y', displayName: 'Custom Y' }]
    ])
    expect(selectGeminiModels(catalog, new Set())).toEqual([
      { key: 'gemini-a', displayName: 'Gemini A', vendor: 'Google' },
      {
        key: 'claude-opus-5-5-high',
        displayName: 'Claude Opus 5.5 (High)',
        vendor: 'Anthropic'
      },
      {
        key: 'gpt-oss-120b-medium',
        displayName: 'GPT-OSS 120B (Medium)',
        vendor: 'OpenAI'
      },
      { key: 'custom-y', displayName: 'Custom Y', vendor: 'Other' }
    ])
  })

  it('maps apiProvider strings to Google, Anthropic, OpenAI, or Other', () => {
    expect(vendorFromApiProvider('API_PROVIDER_GOOGLE_GEMINI')).toBe('Google')
    expect(vendorFromApiProvider('API_PROVIDER_ANTHROPIC')).toBe('Anthropic')
    expect(vendorFromApiProvider('API_PROVIDER_ANTHROPIC_VERTEX')).toBe('Anthropic')
    expect(vendorFromApiProvider('API_PROVIDER_OPENAI')).toBe('OpenAI')
    expect(vendorFromApiProvider('API_PROVIDER_OPENAI_COMPATIBLE')).toBe('OpenAI')
    expect(vendorFromApiProvider('API_PROVIDER_INTERNAL')).toBe('Other')
    expect(vendorFromApiProvider(undefined)).toBe('Other')
  })

  it('respects a non-empty entitledEnums set, excluding non-entitled models', () => {
    const catalog = new Map<string, AntigravityModelInfo>([
      googleModel('gemini-a', 'MODEL_A', 'Gemini A'),
      googleModel('gemini-b', 'MODEL_B', 'Gemini B')
    ])
    const result = selectGeminiModels(catalog, new Set(['MODEL_A']))
    expect(result).toEqual([{ key: 'gemini-a', displayName: 'Gemini A', vendor: 'Google' }])
  })

  it('falls back to unfiltered when entitledEnums is empty (older server, no entitlement data)', () => {
    const catalog = new Map<string, AntigravityModelInfo>([
      googleModel('gemini-a', 'MODEL_A', 'Gemini A'),
      googleModel('gemini-b', 'MODEL_B', 'Gemini B')
    ])
    const result = selectGeminiModels(catalog, new Set())
    expect(result.map((m) => m.key).sort()).toEqual(['gemini-a', 'gemini-b'])
  })

  it('excludes entries with no displayName (unlabelled internal/experimental slots)', () => {
    const catalog = new Map<string, AntigravityModelInfo>([
      googleModel('gemini-a', 'MODEL_A', 'Gemini A'),
      googleModel('gemini-hidden', 'MODEL_H', '')
    ])
    expect(selectGeminiModels(catalog, new Set()).map((m) => m.key)).toEqual(['gemini-a'])
  })

  it('sorts Google first, then Anthropic, then OpenAI, then Other, and alphabetically by displayName within each group', () => {
    const catalog = new Map<string, AntigravityModelInfo>([
      [
        'other-b',
        {
          key: 'other-b',
          enum: 'MODEL_OB',
          displayName: 'Beta Other',
          apiProvider: 'API_PROVIDER_MISC'
        }
      ],
      [
        'other-a',
        {
          key: 'other-a',
          enum: 'MODEL_OA',
          displayName: 'Alpha Other',
          apiProvider: 'API_PROVIDER_MISC'
        }
      ],
      [
        'openai-b',
        {
          key: 'openai-b',
          enum: 'MODEL_OAB',
          displayName: 'GPT Zulu',
          apiProvider: 'API_PROVIDER_OPENAI'
        }
      ],
      [
        'openai-a',
        {
          key: 'openai-a',
          enum: 'MODEL_OAA',
          displayName: 'GPT Alpha',
          apiProvider: 'API_PROVIDER_OPENAI'
        }
      ],
      [
        'claude-s',
        {
          key: 'claude-s',
          enum: 'MODEL_CS',
          displayName: 'Claude Sonnet 5.5 (Medium)',
          apiProvider: 'API_PROVIDER_ANTHROPIC'
        }
      ],
      [
        'claude-o',
        {
          key: 'claude-o',
          enum: 'MODEL_CO',
          displayName: 'Claude Opus 5.5 (High)',
          apiProvider: 'API_PROVIDER_ANTHROPIC'
        }
      ],
      googleModel('gemini-z', 'MODEL_Z', 'Zeta'),
      googleModel('gemini-a', 'MODEL_A', 'Alpha'),
      googleModel('gemini-m', 'MODEL_M', 'Mid')
    ])
    expect(
      selectGeminiModels(catalog, new Set()).map((m) => `${m.vendor}:${m.displayName}`)
    ).toEqual([
      'Google:Alpha',
      'Google:Mid',
      'Google:Zeta',
      'Anthropic:Claude Opus 5.5 (High)',
      'Anthropic:Claude Sonnet 5.5 (Medium)',
      'OpenAI:GPT Alpha',
      'OpenAI:GPT Zulu',
      'Other:Alpha Other',
      'Other:Beta Other'
    ])
  })
})

// ── entitledModelEnums ──────────────────────────────────────────────────────

describe('entitledModelEnums', () => {
  it('reads cascadeModelConfigData.clientModelConfigs[].modelOrAlias.model', () => {
    const userStatus = {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { modelOrAlias: { model: 'MODEL_A' } },
          { modelOrAlias: { model: 'MODEL_B' } }
        ]
      }
    }
    expect(entitledModelEnums(userStatus)).toEqual(new Set(['MODEL_A', 'MODEL_B']))
  })

  it('skips configs with a missing or non-string model name', () => {
    const userStatus = {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { modelOrAlias: { model: 'MODEL_A' } },
          { modelOrAlias: {} },
          { modelOrAlias: { model: 42 } },
          {}
        ]
      }
    }
    expect(entitledModelEnums(userStatus)).toEqual(new Set(['MODEL_A']))
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty object', {}],
    ['null cascadeModelConfigData', { cascadeModelConfigData: null }],
    ['missing clientModelConfigs', { cascadeModelConfigData: {} }],
    ['non-array clientModelConfigs', { cascadeModelConfigData: { clientModelConfigs: 'nope' } }],
    ['a bare string', 'not even an object'],
    ['a number', 42]
  ])('returns an empty set without throwing for %s', (_label, input) => {
    expect(() => entitledModelEnums(input)).not.toThrow()
    expect(entitledModelEnums(input)).toEqual(new Set())
  })
})

// ── bareGeminiModelKey ───────────────────────────────────────────────────────

describe('bareGeminiModelKey', () => {
  it('strips a brand: namespace prefix', () => {
    expect(bareGeminiModelKey('antigravity-gemini-agent:gemini-3-flash-agent')).toBe(
      'gemini-3-flash-agent'
    )
  })

  it('passes through an unprefixed key unchanged', () => {
    expect(bareGeminiModelKey('gemini-3-flash-agent')).toBe('gemini-3-flash-agent')
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty string', '']
  ])('falls back to DEFAULT_GEMINI_MODEL_KEY for %s', (_label, input) => {
    expect(bareGeminiModelKey(input)).toBe(DEFAULT_GEMINI_MODEL_KEY)
  })
})

// ── Stable catalog keys ─────────────────────────────────────────────────────
//
// These keys are the server's own catalog identifiers (`GetAvailableModels`),
// not display labels -- a key absent from the live catalog throws
// `resolveModelEnum`'s "not found" error at session start. `gemini-3-flash-agent`
// resolves but is server-deprecated at generation time. Both seed keys below
// were confirmed live in a direct catalog probe on 2026-09-22;
// `gemini-3.8-flash-high` additionally completed a full Kleron session
// (cascade-ready -> turn-end) on 2026-09-17, so it is the default.
describe('stable catalog keys', () => {
  it('defaults to the proven-working key', () => {
    expect(DEFAULT_GEMINI_MODEL_KEY).toBe('gemini-3.8-flash-high')
  })

  it('seeds exactly the two proven keys, newest first', () => {
    expect(SEED_GEMINI_MODELS).toEqual([
      { key: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash (High)', vendor: 'Google' },
      { key: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash (High)', vendor: 'Google' }
    ])
  })
})

// ── discoverGeminiCatalog (also exercises classifyDiscoveryFailure and ──────
// versionSkewHealth, which are private to models.ts and only reachable
// through this exported entry point) ────────────────────────────────────────

const EP_ATTACHED: AntigravityEndpoint = { httpsPort: 1, csrf: 'x', owned: false }
const EP_OWNED: AntigravityEndpoint = { httpsPort: 1, csrf: 'x', owned: true }

const HEALTHY_CATALOG = new Map<string, AntigravityModelInfo>([
  googleModel('gemini-a', 'MODEL_A', 'Gemini A')
])

describe('discoverGeminiCatalog', () => {
  it('returns a healthy non-empty catalog when discovery succeeds', async () => {
    const server = new AntigravityServerManager()
    vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_ATTACHED)
    vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
    vi.spyOn(server, 'getUserStatus').mockResolvedValue({})

    const result = await discoverGeminiCatalog(server)

    expect(result.models).toEqual([{ key: 'gemini-a', displayName: 'Gemini A', vendor: 'Google' }])
    expect(result.health).toEqual({ state: 'ok' })
  })

  it('treats a failed GetUserStatus as an empty entitlement set, not a discovery failure', async () => {
    // The catalog stays unfiltered (never empty) rather than the whole
    // discovery failing — see the comment on this exact case in models.ts.
    const server = new AntigravityServerManager()
    vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_ATTACHED)
    vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
    vi.spyOn(server, 'getUserStatus').mockRejectedValue(new Error('GetUserStatus HTTP 500'))

    const result = await discoverGeminiCatalog(server)

    expect(result.models).toEqual([{ key: 'gemini-a', displayName: 'Gemini A', vendor: 'Google' }])
    expect(result.health).toEqual({ state: 'ok' })
  })

  it('falls back to the seed catalog (reason seed-fallback) when nothing survives the entitlement filter', async () => {
    const server = new AntigravityServerManager()
    vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_ATTACHED)
    vi.spyOn(server, 'getAvailableModels').mockResolvedValue(new Map())
    vi.spyOn(server, 'getUserStatus').mockResolvedValue({})

    const result = await discoverGeminiCatalog(server)

    expect(result.models).toEqual([...SEED_GEMINI_MODELS])
    expect(result.health).toMatchObject({
      state: 'degraded',
      reason: 'seed-fallback',
      retryable: false
    })
  })

  describe('classifying a discovery failure (never an empty model list)', () => {
    it('reports version-gated for an AntigravityVersionGateError', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockRejectedValue(
        new AntigravityVersionGateError('Antigravity backend rejected the build')
      )

      const result = await discoverGeminiCatalog(server)

      expect(result.models).toEqual([...SEED_GEMINI_MODELS])
      expect(result.models.length).toBeGreaterThan(0)
      expect(result.health).toMatchObject({
        state: 'degraded',
        reason: 'version-gated',
        retryable: false
      })
    })

    it('reports not-installed when AntigravityServerManager.isInstalled() is false', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1'))
      vi.spyOn(AntigravityServerManager, 'isInstalled').mockReturnValue(false)

      const result = await discoverGeminiCatalog(server)

      expect(result.models).toEqual([...SEED_GEMINI_MODELS])
      expect(result.health).toMatchObject({
        state: 'degraded',
        reason: 'not-installed',
        retryable: false
      })
    })

    it.each([
      ['an HTTP 401', 'Antigravity GetAvailableModels HTTP 401: unauthorized'],
      ['an HTTP 403', 'Antigravity GetAvailableModels HTTP 403: forbidden'],
      ['a message mentioning "sign"', 'Please sign in to Antigravity first'],
      ['a message mentioning "auth"', 'Antigravity authentication expired']
    ])('reports not-signed-in for %s (when installed)', async (_label, message) => {
      const server = new AntigravityServerManager()
      vi.spyOn(AntigravityServerManager, 'isInstalled').mockReturnValue(true)
      vi.spyOn(server, 'ensureRunning').mockRejectedValue(new Error(message))

      const result = await discoverGeminiCatalog(server)

      expect(result.models).toEqual([...SEED_GEMINI_MODELS])
      expect(result.health).toMatchObject({
        state: 'degraded',
        reason: 'not-signed-in',
        retryable: true
      })
    })

    it('reports not-running for anything else (installed, no auth/version signal)', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(AntigravityServerManager, 'isInstalled').mockReturnValue(true)
      vi.spyOn(server, 'ensureRunning').mockRejectedValue(
        new Error('Antigravity Heartbeat timed out after 4s')
      )

      const result = await discoverGeminiCatalog(server)

      expect(result.models).toEqual([...SEED_GEMINI_MODELS])
      expect(result.health).toMatchObject({
        state: 'degraded',
        reason: 'not-running',
        retryable: true
      })
      expect(result.health.detail).toMatch(/Heartbeat timed out/)
    })

    it('logs the classified reason and the full underlying error on a discovery failure', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const server = new AntigravityServerManager()
      vi.spyOn(AntigravityServerManager, 'isInstalled').mockReturnValue(true)
      vi.spyOn(server, 'ensureRunning').mockRejectedValue(
        new Error('Antigravity Heartbeat timed out after 4s')
      )

      await discoverGeminiCatalog(server)

      expect(warn).toHaveBeenCalledTimes(1)
      const [line] = warn.mock.calls[0]
      expect(line).toMatch(/not-running/)
      expect(line).toMatch(/Antigravity Heartbeat timed out after 4s/)
    })
  })

  describe('versionSkewHealth (only evaluated on a successful, non-empty catalog)', () => {
    it("is ok when not running an owned server (attached to the IDE's own hub)", async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_ATTACHED)
      vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
      vi.spyOn(server, 'getUserStatus').mockResolvedValue({})
      vi.spyOn(server, 'runningOwnedIdeVersion').mockReturnValue(null)
      const installed = vi.spyOn(server, 'installedIdeVersion')

      const result = await discoverGeminiCatalog(server)

      expect(result.health).toEqual({ state: 'ok' })
      // Never worth probing the install when we're not even running our own server.
      expect(installed).not.toHaveBeenCalled()
    })

    it('is ok when the owned server version matches the installed version', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_OWNED)
      vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
      vi.spyOn(server, 'getUserStatus').mockResolvedValue({})
      vi.spyOn(server, 'runningOwnedIdeVersion').mockReturnValue('2.1.4')
      vi.spyOn(server, 'installedIdeVersion').mockResolvedValue('2.1.4')

      const result = await discoverGeminiCatalog(server)

      expect(result.health).toEqual({ state: 'ok' })
    })

    it('is ok when the installed version is unreadable', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_OWNED)
      vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
      vi.spyOn(server, 'getUserStatus').mockResolvedValue({})
      vi.spyOn(server, 'runningOwnedIdeVersion').mockReturnValue('2.1.4')
      vi.spyOn(server, 'installedIdeVersion').mockResolvedValue(null)

      const result = await discoverGeminiCatalog(server)

      expect(result.health).toEqual({ state: 'ok' })
    })

    it('is degraded/version-gated when the owned server version differs from installed', async () => {
      const server = new AntigravityServerManager()
      vi.spyOn(server, 'ensureRunning').mockResolvedValue(EP_OWNED)
      vi.spyOn(server, 'getAvailableModels').mockResolvedValue(HEALTHY_CATALOG)
      vi.spyOn(server, 'getUserStatus').mockResolvedValue({})
      vi.spyOn(server, 'runningOwnedIdeVersion').mockReturnValue('2.1.4')
      vi.spyOn(server, 'installedIdeVersion').mockResolvedValue('2.2.0')

      const result = await discoverGeminiCatalog(server)

      expect(result.health).toMatchObject({
        state: 'degraded',
        reason: 'version-gated',
        retryable: false
      })
      expect(result.health.detail).toMatch(/2\.1\.4.*2\.2\.0/)
      // The catalog itself is still the real one — a version skew degrades
      // trust in completeness, it does not fall back to the seed list.
      expect(result.models).toEqual([
        { key: 'gemini-a', displayName: 'Gemini A', vendor: 'Google' }
      ])
    })
  })
})
