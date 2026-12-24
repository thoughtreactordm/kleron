// Tests for the `agy acp` contract helpers: the subscription gate, in-band executor error mapping,
// and model and mode selection from `configOptions`. Shapes come from the probe, recorded in wiki
// `spike-agy-acp-probe`.
import { describe, expect, it } from 'vitest'
import type { RequestPermissionRequest, SessionConfigOption } from '@agentclientprotocol/sdk'
import type { ClientConnection, InitializeResponse } from '@agentclientprotocol/sdk'
import {
  AGY_ACP_ARGV,
  agyAuthenticate,
  agyAuthMethodId,
  AgyStartError,
  agyDelegateMode,
  agyModelsOf,
  agyPermissionAnswer,
  agySpawnEnv,
  agySplitModelId,
  agySubscriptionTier,
  agyToolPaths,
  describeAgyExecutorError,
  isAgyExecutorError
} from '../agyAcp'

/** The key session's `configOptions` from the probe, trimmed to three models. */
const KEY_OPTIONS = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gemini-3.1-pro',
    options: [
      { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
      { value: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' }
    ]
  },
  {
    id: 'thought_level',
    name: 'Thinking Level',
    category: 'thought_level',
    type: 'select',
    currentValue: 'low',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' }
    ]
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: 'default',
    options: [
      { value: 'default', name: 'Default' },
      { value: 'accept-edits', name: 'Accept edits' },
      { value: 'plan', name: 'Plan' }
    ]
  }
] as unknown as SessionConfigOption[]

const PROBE_402 =
  '⚠ agent executor error: generating and executing: Error 402, Message: Your prepayment credits ' +
  'are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and ' +
  'billing. Learn more at https://ai.google.dev/gemini-api/docs/billing#prepay. , Status: ' +
  'RESOURCE_EXHAUSTED, Details: []'

describe('agy argv', () => {
  it('never identifies as something else or skips permissions', () => {
    expect(AGY_ACP_ARGV).toEqual(['acp', '--disable-telemetry'])
    expect(AGY_ACP_ARGV.join(' ')).not.toMatch(/override_user_agent_name|dangerously/)
  })
})

describe('agySpawnEnv', () => {
  it('disables agy background auto-updater across every sign-in kind', () => {
    expect(agySpawnEnv({ kind: 'google' })).toEqual({
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', GEMINI_API_KEY: undefined },
      secrets: []
    })
    expect(agySpawnEnv({ kind: 'vertex' })).toEqual({
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', GEMINI_API_KEY: undefined },
      secrets: []
    })
    expect(agySpawnEnv({ kind: 'api-key', apiKey: 'AIza-secret' })).toEqual({
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', GEMINI_API_KEY: 'AIza-secret' },
      secrets: ['AIza-secret']
    })
  })
})

describe('agyAuthenticate', () => {
  const init = (ids: string[]): InitializeResponse =>
    ({ protocolVersion: 1, authMethods: ids.map((id) => ({ id, name: id })) }) as InitializeResponse
  const connWith = (
    request: (method: string, params: unknown) => Promise<unknown>
  ): { conn: ClientConnection; sent: unknown[] } => {
    const sent: unknown[] = []
    const conn = {
      agent: {
        request: (method: string, params: unknown) => {
          sent.push({ method, params })
          return request(method, params)
        }
      }
    } as unknown as ClientConnection
    return { conn, sent }
  }
  const step = <T>(work: () => Promise<T>): Promise<T> => work()

  it('asks agy to use its own Google login with oauth-personal, sending no token', async () => {
    expect(agyAuthMethodId({ kind: 'google' })).toBe('oauth-personal')
    const { conn, sent } = connWith(async () => ({}))
    await agyAuthenticate(
      { kind: 'google' },
      init(['oauth-personal', 'gemini-api-key']),
      step,
      conn
    )
    expect(sent).toEqual([{ method: 'authenticate', params: { methodId: 'oauth-personal' } }])
  })

  it("leaves an agy that doesn't offer oauth-personal to its own Google sign-in", async () => {
    const { conn, sent } = connWith(async () => ({}))
    await agyAuthenticate({ kind: 'google' }, init(['gemini-api-key']), step, conn)
    expect(sent).toEqual([])
  })

  it('gives up with the sign-in remedy when agy never answers', async () => {
    const { conn } = connWith(() => new Promise(() => {}))
    const run = agyAuthenticate({ kind: 'google' }, init(['oauth-personal']), step, conn, 20)
    await expect(run).rejects.toBeInstanceOf(AgyStartError)
    await expect(run).rejects.toThrow(/no answer in 0s.*sign in with Google/)
  })
})

describe('agySubscriptionTier (the subscription gate)', () => {
  it('reads the plan a subscription session reports', () => {
    expect(
      agySubscriptionTier({
        sessionId: 's',
        _meta: { antigravity: { tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } } }
      })
    ).toEqual({ name: 'Google AI Pro', id: 'g1-pro-tier' })
  })

  it('is null on an API key session, where the field is absent', () => {
    expect(agySubscriptionTier({ sessionId: 's' })).toBeNull()
    expect(agySubscriptionTier({ sessionId: 's', _meta: { antigravity: {} } })).toBeNull()
    expect(agySubscriptionTier(null)).toBeNull()
  })

  it('treats any other tier value as a subscription, failing closed', () => {
    expect(agySubscriptionTier({ _meta: { antigravity: { tier: 'g1-pro-tier' } } })).toEqual({})
    expect(agySubscriptionTier({ _meta: { antigravity: { tier: true } } })).toEqual({})
  })
})

describe('agy in-band executor errors', () => {
  it('recognises the prefix, with or without leading whitespace', () => {
    expect(isAgyExecutorError(PROBE_402)).toBe(true)
    expect(isAgyExecutorError(`\n${PROBE_402}`)).toBe(true)
    expect(isAgyExecutorError('pong')).toBe(false)
    expect(isAgyExecutorError('The log said ⚠ agent executor error: earlier')).toBe(false)
  })

  it('maps the probe 402 to a billing remedy', () => {
    const out = describeAgyExecutorError(PROBE_402)
    expect(out).toMatch(
      /^Gemini failed \(402 RESOURCE_EXHAUSTED\): Your prepayment credits are depleted\./
    )
    expect(out).toContain('Top up AI Studio billing')
    expect(out).not.toContain('Details: []')
  })

  it('gives each kind of failure its own remedy', () => {
    const err = (code: number, status: string, message = 'boom'): string =>
      describeAgyExecutorError(
        `⚠ agent executor error: generating and executing: Error ${code}, Message: ${message}, Status: ${status}, Details: []`
      )
    expect(err(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded')).toMatch(/rate limit or quota/)
    expect(err(400, 'INVALID_ARGUMENT', 'API key not valid')).toMatch(/Check the Gemini API key/)
    expect(err(403, 'PERMISSION_DENIED')).toMatch(/Check the Gemini API key/)
    expect(err(404, 'NOT_FOUND')).toMatch(/Pick another Gemini model/)
    expect(err(503, 'UNAVAILABLE')).toMatch(/server error/)
    expect(err(400, 'FAILED_PRECONDITION')).toMatch(/Retry the job/)
  })

  it('still says something useful about an error it cannot parse', () => {
    expect(describeAgyExecutorError('⚠ agent executor error: something odd')).toMatch(
      /^Gemini failed: something odd Retry the job/
    )
  })
})

describe('model and mode selection', () => {
  it('lists models from models.availableModels', () => {
    expect(
      agyModelsOf({
        models: {
          availableModels: [
            { modelId: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' },
            { modelId: 'gemini-3.1-pro-high' },
            { name: 'no id' }
          ]
        }
      })
    ).toEqual([
      { id: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' },
      { id: 'gemini-3.1-pro-high', name: 'gemini-3.1-pro-high' }
    ])
    expect(agyModelsOf({})).toEqual([])
  })

  it('splits a model × thought id against the model option', () => {
    expect(agySplitModelId('gemini-3.1-pro-low', KEY_OPTIONS)).toEqual({
      model: 'gemini-3.1-pro',
      thought: 'low'
    })
    expect(agySplitModelId('gemini-3.8-flash-high', KEY_OPTIONS)).toEqual({
      model: 'gemini-3.8-flash',
      thought: 'high'
    })
    expect(agySplitModelId('gemini-4-neon', KEY_OPTIONS)).toEqual({ model: 'gemini-4-neon' })
    expect(agySplitModelId('claude-opus-5-5-high', KEY_OPTIONS)).toBeNull()
    expect(agySplitModelId('gemini-3.1-pro-low', null)).toBeNull()
  })

  it('picks plan when read-only and accept-edits when writable, falling back to default', () => {
    expect(agyDelegateMode(false, KEY_OPTIONS)).toBe('plan')
    expect(agyDelegateMode(true, KEY_OPTIONS)).toBe('accept-edits')
    expect(agyDelegateMode(true, KEY_OPTIONS.slice(0, 2))).toBe('default')
  })
})

describe('permission answers and tool paths', () => {
  const req = (options: RequestPermissionRequest['options']): RequestPermissionRequest => ({
    sessionId: 's',
    toolCall: { toolCallId: 't' },
    options
  })
  const OPTIONS: RequestPermissionRequest['options'] = [
    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
    { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
  ]

  it("answers with agy's own allow and deny options", () => {
    expect(agyPermissionAnswer(req(OPTIONS), true)).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow' }
    })
    expect(agyPermissionAnswer(req(OPTIONS), false)).toEqual({
      outcome: { outcome: 'selected', optionId: 'deny' }
    })
  })

  it('cancels when there is no option of the needed kind', () => {
    expect(agyPermissionAnswer(req([OPTIONS[0]]), false)).toEqual({
      outcome: { outcome: 'cancelled' }
    })
  })

  it('collects every path an edit names, once', () => {
    expect(
      agyToolPaths({
        locations: [{ path: '/p/out.txt' }],
        content: [{ type: 'diff', path: '/p/out.txt', newText: 'x' }],
        rawInput: { Path: '/p/out.txt', TargetFile: '/p/other.txt' }
      })
    ).toEqual(['/p/out.txt', '/p/other.txt'])
  })
})
