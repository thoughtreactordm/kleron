// The Muse catalog: models read from a real session's config options,
// cached single-flight, closed after the read (no prompt, nothing billed).
import { beforeEach, describe, expect, it } from 'vitest'
import type { AcpProcess, AcpSpawnOptions } from '../../acp/acpProcess'
import { createFakeAcpAgent, type FakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry, WireMessage } from '../../kiro/__tests__/fixtures'
import { museModelsOf, museOptionValues } from '../museAcp'
import {
  cachedMuseCatalog,
  loadMuseCatalog,
  museWindowOf,
  recordMuseCatalog,
  resetMuseCatalogCache
} from '../museCatalog'

function session(): FixtureEntry[] {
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
      msg: { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, authMethods: [] } }
    },
    msg({ id: 2, method: 'session/new', params: {} }),
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 's1',
          update: { sessionUpdate: 'usage_update', used: 0, size: 262_144 }
        }
      }
    },
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        id: 2,
        result: {
          sessionId: 's1',
          configOptions: [
            {
              id: 'model',
              name: 'Model',
              type: 'select',
              currentValue: 'muse-ember-1.1',
              options: [
                { value: 'muse-ember-1.1', name: 'muse-ember-1.1' },
                { value: 'muse-spark-1.3', name: 'muse-spark-1.3' }
              ]
            },
            {
              id: 'mode',
              name: 'Mode',
              type: 'select',
              currentValue: 'onRequest',
              options: [
                { value: 'onRequest', name: 'On request' },
                { value: 'allowAll', name: 'Allow all' }
              ]
            }
          ]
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
  resetMuseCatalogCache()
  spawns = 0
  terminated = 0
})

describe('museModelsOf', () => {
  it('reads the model config option values when no availableModels list exists', () => {
    const sessionResult = {
      configOptions: [
        {
          id: 'model',
          type: 'select',
          options: [{ value: 'muse-ember-1.1' }, { value: 'muse-spark-1.3' }]
        }
      ]
    }
    expect(museModelsOf(sessionResult)).toEqual([
      { id: 'muse-ember-1.1', name: 'muse-ember-1.1' },
      { id: 'muse-spark-1.3', name: 'muse-spark-1.3' }
    ])
  })

  it('prefers the ACP-standard availableModels list with display names', () => {
    const sessionResult = {
      models: { availableModels: [{ modelId: 'muse-wonder-1.0', name: 'Wonder 1.0' }] },
      configOptions: [{ id: 'model', type: 'select', options: [{ value: 'muse-ember-1.1' }] }]
    }
    expect(museModelsOf(sessionResult)).toEqual([{ id: 'muse-wonder-1.0', name: 'Wonder 1.0' }])
  })

  it('flattens grouped select options', () => {
    expect(
      museOptionValues(
        [
          {
            id: 'model',
            type: 'select',
            options: [{ options: [{ value: 'a' }, { value: 'b' }] }]
          }
        ] as never,
        'model'
      )
    ).toEqual(['a', 'b'])
  })
})

describe('muse catalog', () => {
  it('reads models, modes and window from one session, closes it, and shares concurrent reads', async () => {
    const spawn = spawnFor(session())
    const [a, b] = await Promise.all([
      loadMuseCatalog('/tmp', '0.0.0-test', spawn),
      loadMuseCatalog('/tmp', '0.0.0-test', spawn)
    ])
    expect(a).toBe(b)
    expect(spawns).toBe(1)
    expect(a.models.map((m) => m.id)).toEqual(['muse-ember-1.1', 'muse-spark-1.3'])
    expect(a.modes).toEqual(['onRequest', 'allowAll'])
    expect(a.contextLength).toBe(262_144)
    expect(terminated).toBe(1)
    expect(cachedMuseCatalog()).toBe(a)
  })

  it('recordMuseCatalog returns null and caches nothing when a session lists no models', () => {
    expect(recordMuseCatalog({ configOptions: [] })).toBeNull()
    expect(cachedMuseCatalog()).toBeNull()
  })

  it('museWindowOf reads only a positive usage_update size', () => {
    expect(museWindowOf({ sessionUpdate: 'usage_update', size: 100 })).toBe(100)
    expect(museWindowOf({ sessionUpdate: 'usage_update', size: 0 })).toBeUndefined()
    expect(museWindowOf({ sessionUpdate: 'agent_message_chunk' })).toBeUndefined()
    expect(museWindowOf(null)).toBeUndefined()
  })
})
