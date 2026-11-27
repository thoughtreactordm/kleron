// The Gemini key-session catalog (WS40-3): read from a real session's model
// list, cached per sign-in without keeping the key, shared by concurrent
// reads, and refused on a subscription fallback.
import { beforeEach, describe, expect, it } from 'vitest'
import type { AcpProcess, AcpSpawnOptions } from '../../acp/acpProcess'
import { createFakeAcpAgent, type FakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry, WireMessage } from '../../kiro/__tests__/fixtures'
import { AgyStartError, type AgyApiSignIn } from '../agyAcp'
import {
  agySignInFingerprint,
  cachedAgyCatalog,
  loadAgyCatalog,
  resetAgyCatalogCache
} from '../agyCatalog'

const KEY: AgyApiSignIn = { kind: 'api-key', apiKey: 'AIza-test-key-0001' }

function session(tier?: Record<string, unknown>): FixtureEntry[] {
  const msg = (m: Record<string, unknown>): FixtureEntry => ({
    dir: m.method && m.id ? 'client' : 'agent',
    t: 0,
    msg: { jsonrpc: '2.0', ...m } as WireMessage
  })
  return [
    msg({ id: 1, method: 'initialize', params: {} }),
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: 1,
          authMethods: [{ id: 'gemini-api-key', name: 'Gemini API key' }]
        }
      }
    },
    msg({ id: 2, method: 'authenticate', params: {} }),
    { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id: 2, result: {} } },
    msg({ id: 3, method: 'session/new', params: {} }),
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 's1',
          update: { sessionUpdate: 'usage_update', used: 0, size: 1_048_576 }
        }
      }
    },
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        id: 3,
        result: {
          sessionId: 's1',
          models: {
            availableModels: [{ modelId: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' }]
          },
          configOptions: [
            {
              id: 'mode',
              name: 'Mode',
              type: 'select',
              currentValue: 'default',
              options: [
                { value: 'default', name: 'Default' },
                { value: 'accept-edits', name: 'Accept edits' },
                { value: 'plan', name: 'Plan' }
              ]
            }
          ],
          ...(tier && { _meta: { antigravity: { tier } } })
        }
      }
    }
  ]
}

let spawns = 0
let terminated = 0
let fake: FakeAcpAgent

function spawnFor(entries: FixtureEntry[]): (opts: AcpSpawnOptions) => AcpProcess {
  return () => {
    spawns++
    fake = createFakeAcpAgent({ fixture: entries })
    let exit: (v: { code: number; signal: null }) => void = () => {}
    const exited = new Promise<{ code: number; signal: null }>((r) => (exit = r))
    return {
      stream: fake.clientStream,
      exited,
      terminate: async () => {
        terminated++
        fake.connection.close()
        exit({ code: 0, signal: null })
        return exited
      },
      stderrTail: () => []
    }
  }
}

beforeEach(() => {
  resetAgyCatalogCache()
  spawns = 0
  terminated = 0
})

describe('agy key catalog', () => {
  it('fingerprints a sign-in without keeping the key', () => {
    const fp = agySignInFingerprint(KEY)
    expect(fp).not.toContain(KEY.apiKey)
    expect(fp).not.toBe(agySignInFingerprint({ kind: 'api-key', apiKey: 'AIza-other-key-0002' }))
    expect(agySignInFingerprint({ kind: 'vertex' })).toBe('vertex')
  })

  it('reads the models and window from one session, closes it, and shares concurrent reads', async () => {
    const spawn = spawnFor(session())
    const [a, b] = await Promise.all([
      loadAgyCatalog(KEY, '/tmp', spawn),
      loadAgyCatalog(KEY, '/tmp', spawn)
    ])
    expect(a).toEqual({
      models: [{ id: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' }],
      modes: ['default', 'accept-edits', 'plan'],
      contextLength: 1_048_576,
      tier: null
    })
    expect(b).toBe(a)
    expect(spawns).toBe(1)
    expect(terminated).toBe(1)
    expect(fake.received.map((r) => r.method)).not.toContain('session/prompt')
    expect(cachedAgyCatalog(KEY)).toEqual(a)
    expect(cachedAgyCatalog({ kind: 'vertex' })).toBeNull()
  })

  it('refuses a session that fell back to a subscription, and caches nothing', async () => {
    const err = await loadAgyCatalog(
      KEY,
      '/tmp',
      spawnFor(session({ name: 'Google AI Pro' }))
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgyStartError)
    expect((err as AgyStartError).kind).toBe('subscription')
    expect(cachedAgyCatalog(KEY)).toBeNull()
    expect(terminated).toBe(1)
  })
})
