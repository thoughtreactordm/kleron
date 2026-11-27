import { describe, it, expect, vi, type Mock } from 'vitest'
import {
  createAntigravityUsageFetcher,
  humanizeTeamsTier,
  parseAntigravityQuotaSummary,
  parseAntigravityUserStatus
} from '../antigravityUsage'
import { windowsForModel, type ProviderUsageSnapshot } from '@shared/providerUsage'

type UsageFetchContext = Parameters<ReturnType<typeof createAntigravityUsageFetcher>['fetch']>[0]

function createFakeContext(overrides?: Partial<UsageFetchContext>): UsageFetchContext {
  return {
    now: 1_790_000_000_000,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    getSecret: () => '',
    log: vi.fn(),
    ...overrides
  }
}

interface FakeServer {
  currentEndpoint: Mock
  getUserStatus: Mock
  retrieveUserQuotaSummary?: Mock
  resolveModelKeySync?: Mock
}

function createFakeServer(overrides?: {
  endpoint?: unknown
  getUserStatus?: Mock
  retrieveUserQuotaSummary?: Mock
  resolveModelKeySync?: Mock
}): FakeServer {
  return {
    currentEndpoint: vi.fn().mockReturnValue(overrides?.endpoint ?? null),
    getUserStatus: overrides?.getUserStatus ?? vi.fn(),
    ...(overrides?.retrieveUserQuotaSummary && {
      retrieveUserQuotaSummary: overrides.retrieveUserQuotaSummary
    }),
    ...(overrides?.resolveModelKeySync && {
      resolveModelKeySync: overrides.resolveModelKeySync
    })
  }
}

const preloadedQuotaSummary = {
  response: {
    groups: [
      {
        displayName: 'Gemini Models',
        description: 'Models within this group: Gemini Flash, Gemini Pro',
        buckets: [
          {
            bucketId: 'gemini-weekly',
            displayName: 'Weekly Limit Remaining',
            description:
              'You have used some of your weekly limit, it will fully refresh in 3 days, 13 hours.',
            window: 'weekly',
            remainingFraction: 0.38806513,
            resetTime: '2026-10-01T11:58:44Z'
          },
          {
            bucketId: 'gemini-5h',
            displayName: 'Five Hour Limit Remaining',
            description:
              'You have used some of your 5-hour limit, it will fully refresh in 4 hours, 21 minutes.',
            window: '5h',
            remainingFraction: 0.92214,
            resetTime: '2026-09-28T02:40:01Z'
          }
        ]
      },
      {
        displayName: 'Claude and GPT models',
        description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS',
        buckets: [
          {
            bucketId: '3p-weekly',
            displayName: 'Weekly Limit Remaining',
            window: 'weekly',
            remainingFraction: 1,
            resetTime: '2026-10-04T22:18:16Z'
          },
          {
            bucketId: '3p-5h',
            displayName: 'Five Hour Limit Remaining',
            window: '5h',
            remainingFraction: 1,
            resetTime: '2026-09-28T03:18:16Z'
          }
        ]
      }
    ],
    description:
      'Within each group, models share a weekly limit and a 5-hour limit. Quota is consumed proportionally to the cost of the tokens. Thus, limits will last longer with shorter tasks or using more cost-effective models. The 5-hour limit smooths out aggregate demand to fairly distribute global capacity across all users, while your weekly limit is tied directly to your individual tier.'
  }
}

describe('humanizeTeamsTier', () => {
  it('strips TEAMS_TIER_ prefix and title-cases the result', () => {
    expect(humanizeTeamsTier('TEAMS_TIER_PRO')).toBe('Pro')
    expect(humanizeTeamsTier('TEAMS_TIER_ENTERPRISE_PLUS')).toBe('Enterprise Plus')
  })

  it('returns null for empty tier strings', () => {
    expect(humanizeTeamsTier('')).toBeNull()
    expect(humanizeTeamsTier('TEAMS_TIER_')).toBeNull()
  })
})

describe('parseAntigravityUserStatus', () => {
  const realisticPayload = {
    planStatus: {
      planInfo: {
        planName: 'Pro',
        teamsTier: 'TEAMS_TIER_PRO',
        monthlyPromptCredits: 1000,
        monthlyFlowCredits: 500
      },
      availablePromptCredits: 500,
      availableFlowCredits: 250
    },
    cascadeModelConfigData: {
      clientModelConfigs: [
        {
          modelOrAlias: { model: 'MODEL_GEMINI_3_5_FLASH_LOW' },
          label: 'Gemini 3.5 Flash',
          quotaInfo: {
            remainingFraction: 0.9,
            resetTime: '2026-09-27T00:00:00.000Z'
          }
        },
        {
          modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
          label: 'Gemini 3.8 Flash (High)',
          quotaInfo: {
            remainingFraction: 0.25,
            resetTime: '2026-09-27T04:00:00.000Z'
          }
        }
      ]
    }
  }

  it('parses realistic payload with sorted windows, converted model keys, credits, and no warning', () => {
    const server = {
      currentEndpoint: vi.fn().mockReturnValue(null),
      getUserStatus: vi.fn(),
      resolveModelKeySync: vi.fn((enumString: string) => {
        if (enumString === 'MODEL_GEMINI_3_8_FLASH_HIGH') return 'gemini-3.8-flash-high'
        if (enumString === 'MODEL_GEMINI_3_5_FLASH_LOW') return 'gemini-3.5-flash-low'
        return undefined
      })
    }
    const parsed = parseAntigravityUserStatus(realisticPayload, server)

    expect(parsed.planName).toBe('Pro')
    expect(parsed.warn).toBe(false)

    // Windows sorted by pressure: 75% first, then 10%
    expect(parsed.windows).toHaveLength(2)
    const [first, second] = parsed.windows

    expect(first.percentUsed).toBe(75)
    expect(first.id).toBe('MODEL_GEMINI_3_8_FLASH_HIGH')
    expect(first.model).toBe('gemini-3.8-flash-high')
    expect(first.label).toBe('Gemini 3.8 Flash (High)')
    expect(first.subtitle).toBe('Model quota')
    expect(first.windowMinutes).toBeNull()
    expect(first.resetsAt).toBe(Date.parse('2026-09-27T04:00:00.000Z'))

    expect(second.percentUsed).toBeCloseTo(10)
    expect(second.id).toBe('MODEL_GEMINI_3_5_FLASH_LOW')
    expect(second.model).toBe('gemini-3.5-flash-low')
    expect(second.label).toBe('Gemini 3.5 Flash')

    // Credits
    expect(parsed.credits).toEqual([
      { label: 'Prompt credits', balance: 500, total: 1000, unit: 'credits' },
      { label: 'Flow credits', balance: 250, total: 500, unit: 'credits' }
    ])
  })

  it('sets warn true when remainingFraction is below 0.10 (e.g. 0.05)', () => {
    const payload = {
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
            quotaInfo: {
              remainingFraction: 0.05,
              resetTime: '2026-09-27T04:00:00.000Z'
            }
          }
        ]
      }
    }
    const parsed = parseAntigravityUserStatus(payload)
    expect(parsed.warn).toBe(true)
    expect(parsed.windows[0].percentUsed).toBe(95)
  })

  it('sets warn true when available credits are below 10% of monthly allotment', () => {
    const promptLow = {
      planStatus: {
        planInfo: { monthlyPromptCredits: 1000 },
        availablePromptCredits: 50
      }
    }
    expect(parseAntigravityUserStatus(promptLow).warn).toBe(true)

    const flowLow = {
      planStatus: {
        planInfo: { monthlyFlowCredits: 500 },
        availableFlowCredits: 20
      }
    }
    expect(parseAntigravityUserStatus(flowLow).warn).toBe(true)
  })

  it('handles missing sections gracefully without throwing', () => {
    const empty1 = parseAntigravityUserStatus({})
    expect(empty1).toEqual({ planName: null, windows: [], credits: [], warn: false })

    const empty2 = parseAntigravityUserStatus(null)
    expect(empty2).toEqual({ planName: null, windows: [], credits: [], warn: false })

    const empty3 = parseAntigravityUserStatus(undefined)
    expect(empty3).toEqual({ planName: null, windows: [], credits: [], warn: false })

    const empty4 = parseAntigravityUserStatus({
      cascadeModelConfigData: { clientModelConfigs: [{}] }
    })
    expect(empty4.windows).toEqual([])
  })

  it('falls back to teamsTier when planName is absent', () => {
    const payload = {
      planStatus: {
        planInfo: {
          teamsTier: 'TEAMS_TIER_PRO'
        }
      }
    }
    const parsed = parseAntigravityUserStatus(payload)
    expect(parsed.planName).toBe('Pro')
  })

  it('yields model from modelId when present on clientModelConfigs entry', () => {
    const payload = {
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_PLACEHOLDER_M319' },
            modelId: 'gemini-3.8-flash-medium',
            label: 'Gemini 3.8 Flash (Medium)',
            quotaInfo: {
              remainingFraction: 0.5,
              resetTime: '2026-09-27T04:00:00.000Z'
            }
          }
        ]
      }
    }
    const parsed = parseAntigravityUserStatus(payload)
    expect(parsed.windows).toHaveLength(1)
    expect(parsed.windows[0].model).toBe('gemini-3.8-flash-medium')
    expect(parsed.windows[0].id).toBe('MODEL_PLACEHOLDER_M319')
    expect(parsed.windows[0].label).toBe('Gemini 3.8 Flash (Medium)')
  })

  it('falls back to lowercased enum when modelId and catalog key are absent', () => {
    const payload = {
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_UNKNOWN_VARIANT' },
            quotaInfo: {
              remainingFraction: 0.5,
              resetTime: '2026-09-27T04:00:00.000Z'
            }
          }
        ]
      }
    }
    const parsed = parseAntigravityUserStatus(payload)
    expect(parsed.windows[0].model).toBe('model_unknown_variant')
  })
})

describe('parseAntigravityQuotaSummary', () => {
  it('parses preloaded quota summary with 4 windows, correct pools, labels, appliesTo, and percentUsed', () => {
    const windows = parseAntigravityQuotaSummary(preloadedQuotaSummary)
    expect(windows).toHaveLength(4)

    const gemini5h = windows.find((w) => w.id === 'gemini-5h')
    expect(gemini5h).toBeDefined()
    expect(gemini5h?.id).toBe('gemini-5h')
    expect(gemini5h?.label).toBe('Session')
    expect(gemini5h?.windowMinutes).toBe(300)
    expect(gemini5h?.pool).toBe('Gemini Models')
    expect(gemini5h?.appliesTo).toEqual(['gemini-flash', 'gemini-pro', 'gemini'])
    expect(gemini5h?.percentUsed).toBeCloseTo(7.8, 1)

    const claudeWeekly = windows.find((w) => w.id === '3p-weekly')
    expect(claudeWeekly).toBeDefined()
    expect(claudeWeekly?.appliesTo).toEqual([
      'claude-opus',
      'claude-sonnet',
      'gpt-oss',
      'claude',
      'gpt'
    ])
    expect(claudeWeekly?.windowMinutes).toBe(10080)
    expect(claudeWeekly?.pool).toBe('Claude and GPT models')
    expect(claudeWeekly?.label).toBe('Weekly')
  })

  it('keeps full model names so two Gemini pools stay distinct', () => {
    const windows = parseAntigravityQuotaSummary({
      groups: [
        {
          // The server's own wording (RetrieveUserQuotaSummary, 2026-11-11): the
          // Argon pool's description lists no models, so its name is the source.
          displayName: 'Gemini 4 Argon',
          description:
            'For paid Pro plans, Argon quota is separate. Higher Argon quota (included as part of the larger Gemini quota bucket) is available on Ultra plans.',
          buckets: [{ bucketId: 'argon-weekly', window: 'weekly', remainingFraction: 0.55 }]
        },
        {
          // No model list: fall back to the displayName, minus generic words.
          displayName: 'Claude and GPT models',
          buckets: [{ bucketId: '3p-5h', window: '5h', remainingFraction: 1 }]
        }
      ]
    })
    expect(windows.find((w) => w.id === 'argon-weekly')?.appliesTo).toEqual(['gemini-4-argon'])
    expect(windows.find((w) => w.id === '3p-5h')?.appliesTo).toEqual(['claude', 'gpt'])
  })

  // RetrieveUserQuotaSummary as served on 2026-11-12 (2.31.0), account fields removed.
  // GetUserStatus tied every gemini-4-hydrogen-* model to the gemini-5h bucket
  // (same remainingFraction and resetTime), yet the description lists only
  // Flash and Pro.
  const liveQuotaSummary = {
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          description: 'Models within this group: Gemini Flash, Gemini Pro',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.88 },
            { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.97 }
          ]
        },
        {
          displayName: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS',
          buckets: [
            { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.18 },
            { bucketId: '3p-5h', window: '5h', remainingFraction: 1 }
          ]
        },
        {
          displayName: 'Gemini 4 Argon',
          description:
            'For paid Pro plans, Argon quota is separate. Higher Argon quota (included as part of the larger Gemini quota bucket) is available on Ultra plans.',
          buckets: [
            { bucketId: 'gemini-argon-wtu-weekly', window: 'weekly', remainingFraction: 0.13 }
          ]
        }
      ]
    }
  }

  it('narrows the live payload to the pool each model draws on', () => {
    const windows = parseAntigravityQuotaSummary(liveQuotaSummary)
    const ids = (model?: string): string[] => windowsForModel(windows, model).map((w) => w.id)
    const gemini = ['gemini-weekly', 'gemini-5h']
    const thirdParty = ['3p-weekly', '3p-5h']

    for (const hydrogen of ['gemini-4-hydrogen-high', 'antigravity:gemini-4-hydrogen-xhigh']) {
      expect(ids(hydrogen)).toEqual(gemini)
    }
    expect(ids('gemini-3.8-flash-high')).toEqual(gemini)
    expect(ids('Gemini 3.1 Pro (High)')).toEqual(gemini)
    expect(ids('gemini-4-argon-medium')).toEqual(['gemini-argon-wtu-weekly'])
    expect(ids('claude-opus-5-5-high')).toEqual(thirdParty)
    expect(ids('claude-sonnet-5-5-low')).toEqual(thirdParty)
    expect(ids('gpt-oss-120b-medium')).toEqual(thirdParty)
    expect(ids('mystery-model')).toHaveLength(5)
  })

  it('accepts unwrapped { groups } shape, and returns [] for null, {}, and a group with no buckets', () => {
    const unwrapped = {
      groups: [
        {
          displayName: 'Gemini Models',
          description: 'Models within this group: Gemini Flash',
          buckets: [
            {
              bucketId: 'gemini-5h',
              displayName: 'Five Hour Limit Remaining',
              window: '5h',
              remainingFraction: 0.5,
              resetTime: '2026-09-28T02:40:01Z'
            }
          ]
        }
      ]
    }
    const windows = parseAntigravityQuotaSummary(unwrapped)
    expect(windows).toHaveLength(1)
    expect(windows[0].id).toBe('gemini-5h')

    expect(parseAntigravityQuotaSummary(null)).toEqual([])
    expect(parseAntigravityQuotaSummary({})).toEqual([])
    expect(parseAntigravityQuotaSummary({ groups: [{ displayName: 'Empty' }] })).toEqual([])
  })
})

describe('createAntigravityUsageFetcher', () => {
  it('reports nothing pending and never touches the server while chats run on agy acp', async () => {
    const server = {
      currentEndpoint: vi.fn().mockReturnValue({ port: 1 }),
      getUserStatus: vi.fn()
    }
    const fetcher = createAntigravityUsageFetcher({ server, readable: () => false })
    const snapshot = await fetcher.fetch(createFakeContext())
    expect(server.currentEndpoint).not.toHaveBeenCalled()
    expect(server.getUserStatus).not.toHaveBeenCalled()
    expect(snapshot.available).toBe(false)
    expect(snapshot.notStarted).toBeFalsy()
    expect(snapshot.error).toBeNull()
  })

  it('returns notStarted snapshot and never calls getUserStatus when endpoint is null', async () => {
    const server = {
      currentEndpoint: vi.fn().mockReturnValue(null),
      getUserStatus: vi.fn()
    }
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(server.currentEndpoint).toHaveBeenCalled()
    expect(server.getUserStatus).not.toHaveBeenCalled()

    expect(snapshot.brand).toBe('antigravity')
    expect(snapshot.available).toBe(false)
    expect(snapshot.notStarted).toBe(true)
    expect(snapshot.limitsAvailable).toBe(false)
    expect(snapshot.error).toBeNull()
    expect(snapshot.source).toBe('language-server')
    expect(snapshot.windows).toEqual([])
    expect(snapshot.credits).toEqual([])
    expect(snapshot.updatedAt).toBe(ctx.now)
  })

  it('fetches live status and returns available snapshot when endpoint is present', async () => {
    const endpoint = { httpsPort: 51717, csrf: 'test-token' }
    const raw = {
      planStatus: {
        planInfo: { planName: 'Pro' }
      },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
            quotaInfo: { remainingFraction: 0.25 }
          }
        ]
      }
    }
    const server = {
      currentEndpoint: vi.fn().mockReturnValue(endpoint),
      getUserStatus: vi.fn().mockResolvedValue(raw),
      // The model key comes from the server's catalog, not from the enum string.
      resolveModelKeySync: vi.fn((e: string) =>
        e === 'MODEL_GEMINI_3_8_FLASH_HIGH' ? 'gemini-3.8-flash-high' : undefined
      )
    }
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot = await fetcher.fetch(ctx)

    expect(server.getUserStatus).toHaveBeenCalledWith(endpoint)
    expect(snapshot.available).toBe(true)
    expect(snapshot.limitsAvailable).toBe(true)
    expect(snapshot.planName).toBe('Pro')
    expect(snapshot.source).toBe('language-server')
    expect(snapshot.error).toBeNull()
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0].percentUsed).toBe(75)
    expect(snapshot.windows[0].model).toBe('gemini-3.8-flash-high')
  })

  it('returns error snapshot and logs when getUserStatus rejects', async () => {
    const endpoint = { httpsPort: 51717 }
    const server = {
      currentEndpoint: vi.fn().mockReturnValue(endpoint),
      getUserStatus: vi.fn().mockRejectedValue(new Error('Connect-RPC failed'))
    }
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(false)
    expect(snapshot.source).toBe('language-server')
    expect(snapshot.error).toBe('Connect-RPC failed')
    expect(ctx.log).toHaveBeenCalledWith(expect.stringContaining('Connect-RPC failed'))
  })

  it('uses pooled windows when retrieveUserQuotaSummary resolves with summary', async () => {
    const endpoint = { httpsPort: 51717, csrf: 'test-token' }
    const raw = {
      planStatus: {
        planInfo: { planName: 'Pro' }
      },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
            quotaInfo: { remainingFraction: 0.25 }
          }
        ]
      }
    }
    const server = createFakeServer({
      endpoint,
      getUserStatus: vi.fn().mockResolvedValue(raw),
      retrieveUserQuotaSummary: vi.fn().mockResolvedValue(preloadedQuotaSummary)
    })
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot = await fetcher.fetch(ctx)

    expect(server.getUserStatus).toHaveBeenCalledWith(endpoint)
    expect(server.retrieveUserQuotaSummary).toHaveBeenCalledWith(endpoint)
    expect(snapshot.available).toBe(true)
    expect(snapshot.limitsAvailable).toBe(true)
    expect(snapshot.planName).toBe('Pro')
    expect(snapshot.windows).toHaveLength(4)
    // Sorted by pressure: gemini-weekly (~61.19% used) first, then gemini-5h (~7.78%)
    expect(snapshot.windows[0].id).toBe('gemini-weekly')
    expect(snapshot.windows[1].id).toBe('gemini-5h')
    expect(snapshot.windows[0].percentUsed).toBeCloseTo(61.19, 1)
  })

  it('falls back to per-model windows when retrieveUserQuotaSummary rejects', async () => {
    const endpoint = { httpsPort: 51717, csrf: 'test-token' }
    const raw = {
      planStatus: {
        planInfo: { planName: 'Pro' }
      },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
            quotaInfo: { remainingFraction: 0.25 }
          }
        ]
      }
    }
    const server = createFakeServer({
      endpoint,
      getUserStatus: vi.fn().mockResolvedValue(raw),
      retrieveUserQuotaSummary: vi.fn().mockRejectedValue(new Error('Connect-RPC failed'))
    })
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(true)
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0].id).toBe('MODEL_GEMINI_3_8_FLASH_HIGH')
    expect(snapshot.windows[0].percentUsed).toBe(75)
  })

  it('falls back to per-model windows when retrieveUserQuotaSummary is absent', async () => {
    const endpoint = { httpsPort: 51717, csrf: 'test-token' }
    const raw = {
      planStatus: {
        planInfo: { planName: 'Pro' }
      },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelOrAlias: { model: 'MODEL_GEMINI_3_8_FLASH_HIGH' },
            quotaInfo: { remainingFraction: 0.25 }
          }
        ]
      }
    }
    const server = createFakeServer({
      endpoint,
      getUserStatus: vi.fn().mockResolvedValue(raw)
    })
    const fetcher = createAntigravityUsageFetcher({ server })
    const ctx = createFakeContext()

    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(true)
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0].id).toBe('MODEL_GEMINI_3_8_FLASH_HIGH')
    expect(snapshot.windows[0].percentUsed).toBe(75)
  })
})

describe('createAntigravityUsageFetcher catalog loading', () => {
  it('loads the model catalog once before resolving per-model keys', async () => {
    let catalog: Map<string, string> | null = null
    const server = {
      currentEndpoint: vi.fn().mockReturnValue({ port: 1 }),
      getUserStatus: vi.fn().mockResolvedValue({
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_M319' },
              label: 'Gemini 3.8 Flash (Medium)',
              quotaInfo: { remainingFraction: 0.5, resetTime: '2026-09-28T02:40:01Z' }
            }
          ]
        }
      }),
      // Cold until getAvailableModels runs, like the real server manager.
      resolveModelKeySync: vi.fn((e: string) => catalog?.get(e)),
      getAvailableModels: vi.fn(async () => {
        catalog = new Map([['MODEL_PLACEHOLDER_M319', 'gemini-3.8-flash-medium']])
        return catalog
      })
    }
    const fetcher = createAntigravityUsageFetcher({ server })

    const first = await fetcher.fetch(createFakeContext())
    await fetcher.fetch(createFakeContext())

    expect(first.windows[0].model).toBe('gemini-3.8-flash-medium')
    expect(server.getAvailableModels).toHaveBeenCalledTimes(1)
    expect(server.getAvailableModels).toHaveBeenCalledWith({ port: 1 })
  })
})
