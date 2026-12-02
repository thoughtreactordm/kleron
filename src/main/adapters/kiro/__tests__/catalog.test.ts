import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import {
  EMPTY_KIRO_CATALOG,
  kiroEfforts,
  kiroEffortValue,
  kiroHasPlanMode,
  type KiroCatalogResult
} from '../../../../shared/kiroCatalog'
import { createKiroCatalogStore, discoverKiroCatalog, kiroCatalogFrom } from '../catalog'
import type { AcpExit as KiroExit, AcpProcess as KiroProcess } from '../../acp/acpProcess'
import { createFakeAcpAgent, type FakeAcpAgent } from './fakeAcpAgent'
import { loadFixture, wireMessages, type FixtureEntry, type WireMessage } from './fixtures'

/**
 * The fixture's `initialize` and `session/new` traffic as a fresh session sees
 * it (the probe pinned haiku; a default session starts on `auto`), plus a
 * recorded `session/delete`.
 */
function discoveryFixture(edit: (json: string) => string = (json) => json): FixtureEntry[] {
  const all = JSON.parse(
    edit(
      JSON.stringify(loadFixture('cost'))
        .split('"currentValue":"claude-haiku-4.5"')
        .join('"currentValue":"auto"')
    )
  ) as FixtureEntry[]
  const out: FixtureEntry[] = []
  let requests = 0
  for (const e of all) {
    if (e.dir === 'client' && e.msg.method && e.msg.id != null && ++requests > 2) break
    out.push(e)
  }
  const sessionId = createdResult(out).sessionId
  out.push(
    {
      dir: 'client',
      t: 0,
      msg: { jsonrpc: '2.0', id: 9100, method: 'session/delete', params: { sessionId } }
    },
    { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id: 9100, result: {} } }
  )
  return out
}

function createdResult(entries: FixtureEntry[]): {
  sessionId: string
  configOptions: SessionConfigOption[]
} {
  const created = wireMessages(entries).find(
    ({ dir, msg }) => dir === 'agent' && !!(msg.result as { sessionId?: string })?.sessionId
  )
  return created!.msg.result as { sessionId: string; configOptions: SessionConfigOption[] }
}

/** The `model` select option, wherever it appears in a fixture's JSON. */
const MODEL_OPTION = /\{"type":"select","id":"model".*?"category":"model".*?\]\},?/g

const notification = (msg: Omit<WireMessage, 'jsonrpc'>): FixtureEntry => ({
  dir: 'agent',
  t: 0,
  msg: { jsonrpc: '2.0', ...msg }
})

interface Spawned {
  fake: FakeAcpAgent | null
  cwd: string
  terminated: boolean
}

/** A fake `kiro-cli acp` child over the fake ACP agent, or one that fails to spawn. */
function spawner(
  script: { fixture: FixtureEntry[] } | { spawnError: string } | { hang: true; stderr: string[] },
  spawned: Spawned[]
): (cwd: string, onStderrLine: (line: string) => void) => KiroProcess {
  return (cwd, onStderrLine) => {
    let resolveExit!: (exit: KiroExit) => void
    const exited = new Promise<KiroExit>((r) => (resolveExit = r))
    const s: Spawned = { fake: null, cwd, terminated: false }
    spawned.push(s)
    if ('spawnError' in script) {
      resolveExit({ code: null, signal: null, spawnError: script.spawnError })
      const fake = createFakeAcpAgent({ fixture: [] })
      fake.crash()
      return { stream: fake.clientStream, exited, terminate: () => exited, stderrTail: () => [] }
    }
    const fake = createFakeAcpAgent({
      fixture: 'hang' in script ? loadFixture('signed-out') : script.fixture
    })
    s.fake = fake
    if ('hang' in script) script.stderr.forEach(onStderrLine)
    return {
      stream: fake.clientStream,
      exited,
      terminate: () => {
        s.terminated = true
        resolveExit({ code: 0, signal: null })
        fake.connection.close()
        return exited
      },
      stderrTail: () => []
    }
  }
}

const deps = (
  spawn: ReturnType<typeof spawner>,
  extra = {}
): Parameters<typeof discoverKiroCatalog>[0] => ({
  spawn,
  clientVersion: () => '0.0.0-test',
  ...extra
})

describe('kiroCatalogFrom', () => {
  it('maps Kiro’s advertised options onto models, modes and defaults', () => {
    const { configOptions } = createdResult(discoveryFixture())
    const catalog = kiroCatalogFrom(configOptions, { image: true })

    expect(catalog.defaultModel).toBe('auto')
    expect(catalog.models.map((m) => m.id)).toContain('claude-sonnet-4.5')
    expect(catalog.models[0]).toMatchObject({ id: 'auto', name: 'Auto', rateMultiplier: 1 })
    expect(catalog.models.find((m) => m.id === 'claude-haiku-4.5')).toMatchObject({
      name: 'Claude Haiku 4.5',
      rateMultiplier: 0.4,
      rateUnit: 'Credit',
      effortLevels: []
    })
    expect(catalog.defaultMode).toBe('vibe')
    expect(catalog.modes.map((m) => m.id)).toEqual(
      expect.arrayContaining(['vibe', 'spec', 'plan', 'autonomous'])
    )
    expect(catalog.image).toBe(true)
  })

  it('builds effort only from what each model advertises', () => {
    const options = [
      {
        type: 'select',
        id: 'model',
        name: 'Model',
        category: 'model',
        currentValue: 'auto',
        options: [
          { value: 'auto', name: 'Auto', _meta: { kiro: { hasEffort: false } } },
          {
            value: 'opus',
            name: 'Opus',
            _meta: { kiro: { hasEffort: true, effortLevels: ['low', 'medium', 'High', 'turbo'] } }
          }
        ]
      }
    ] as SessionConfigOption[]
    const catalog = kiroCatalogFrom(options)
    const [auto, opus] = catalog.models

    expect(auto.effortLevels).toEqual([])
    expect(kiroEfforts(auto.effortLevels)).toEqual([]) // no picker
    // Only values that name a Kleron level reach the picker; Kiro's token goes back.
    expect(kiroEfforts(opus.effortLevels)).toEqual(['low', 'medium', 'high'])
    expect(kiroEffortValue('high', opus.effortLevels)).toBe('High')
    expect(kiroEffortValue('max', opus.effortLevels)).toBeUndefined()

    // A live `effortLevel` option applies to the model it is advertised on.
    const live = kiroCatalogFrom(
      [
        { ...options[0], currentValue: 'auto' } as SessionConfigOption,
        {
          type: 'select',
          id: 'effortLevel',
          name: 'Effort',
          currentValue: 'low',
          options: [{ value: 'low', name: 'Low' }]
        } as SessionConfigOption
      ],
      { live: true },
      catalog
    )
    expect(live.models[0].effortLevels).toEqual(['low'])
  })

  it('offers Plan only when Kiro advertises a plan mode', () => {
    const { configOptions } = createdResult(discoveryFixture())
    expect(kiroHasPlanMode(kiroCatalogFrom(configOptions))).toBe(true)
    const withoutPlan = configOptions.map((o) =>
      o.id === 'mode' && o.type === 'select'
        ? { ...o, options: o.options.filter((v) => 'value' in v && v.value !== 'plan') }
        : o
    ) as SessionConfigOption[]
    expect(kiroHasPlanMode(kiroCatalogFrom(withoutPlan))).toBe(false)
  })
})

describe('discoverKiroCatalog', () => {
  it('reads the catalog off one throwaway session, then deletes it and reaps the process', async () => {
    const spawned: Spawned[] = []
    const result = await discoverKiroCatalog(
      deps(spawner({ fixture: discoveryFixture() }, spawned))
    )

    expect(result.health).toEqual({ state: 'ok' })
    expect(result.catalog.defaultModel).toBe('auto')
    expect(result.catalog.models).toHaveLength(9)
    expect(result.catalog.image).toBe(true)

    const [s] = spawned
    const received = s.fake!.received
    expect(received.map((r) => r.method)).toEqual(['initialize', 'session/new', 'session/delete'])
    // A neutral temp cwd and no MCP servers: nothing of the user's is exposed.
    expect(received[1].params).toMatchObject({ cwd: s.cwd, mcpServers: [] })
    expect(received[2].params).toEqual({ sessionId: createdResult(discoveryFixture()).sessionId })
    expect(s.terminated).toBe(true)
    expect(existsSync(s.cwd)).toBe(false)
  })

  it('waits for a model list that arrives late, in a config_option_update', async () => {
    const late = createdResult(discoveryFixture()).configOptions
    const fixture = discoveryFixture((json) =>
      // Drop the model option from the session/new traffic…
      json.replace(MODEL_OPTION, '')
    )
    // …and send it right after, as Kiro sometimes does.
    const response = fixture.findIndex(
      (e) => e.dir === 'agent' && !!(e.msg.result as { sessionId?: string })?.sessionId
    )
    fixture.splice(
      response + 1,
      0,
      notification({
        method: 'session/update',
        params: {
          sessionId: 's',
          update: { sessionUpdate: 'config_option_update', configOptions: late }
        }
      })
    )
    expect(createdResult(fixture).configOptions.some((o) => o.id === 'model')).toBe(false)

    const result = await discoverKiroCatalog(deps(spawner({ fixture }, [])))
    expect(result.health.state).toBe('ok')
    expect(result.catalog.models).toHaveLength(9)
    expect(result.catalog.defaultModel).toBe('auto')
  })

  it('reports no models, retryably, when Kiro never lists any', async () => {
    const fixture = discoveryFixture((json) => json.replace(MODEL_OPTION, ''))
    const spawned: Spawned[] = []
    const result = await discoverKiroCatalog(
      deps(spawner({ fixture }, spawned), { lateModelsWaitMs: 30 })
    )
    expect(result.health).toMatchObject({ state: 'degraded', reason: 'no-models', retryable: true })
    expect(spawned[0].terminated).toBe(true)
  })

  it('isolates failures as degraded health with a remedy, never a throw', async () => {
    const missing = await discoverKiroCatalog(
      deps(spawner({ spawnError: 'spawn kiro-cli ENOENT' }, []))
    )
    expect(missing.catalog).toEqual(EMPTY_KIRO_CATALOG)
    expect(missing.health).toMatchObject({
      state: 'degraded',
      reason: 'not-installed',
      retryable: false
    })

    const signedOut = await discoverKiroCatalog(
      deps(
        spawner(
          {
            hang: true,
            stderr: ['error: You are not logged in, please log in with kiro-cli login']
          },
          []
        ),
        { timeoutMs: 50 }
      )
    )
    expect(signedOut.health).toMatchObject({
      state: 'degraded',
      reason: 'signed-out',
      retryable: true
    })
    expect(signedOut.health.detail).toMatch(/kiro-cli login/)

    const spawned: Spawned[] = []
    const v2 = await discoverKiroCatalog(
      deps(spawner({ fixture: loadFixture('engine-v2') }, spawned))
    )
    expect(v2.health).toMatchObject({ state: 'degraded', reason: 'too-old', retryable: false })
    expect(spawned[0].fake!.received.map((r) => r.method)).toEqual(['initialize'])
    expect(spawned[0].terminated).toBe(true)
  })
})

describe('createKiroCatalogStore', () => {
  const ok = (models: string[], defaultModel = models[0]): KiroCatalogResult => ({
    catalog: {
      ...EMPTY_KIRO_CATALOG,
      models: models.map((id) => ({ id, name: id, effortLevels: [] })),
      defaultModel
    },
    health: { state: 'ok' }
  })
  const failed: KiroCatalogResult = {
    catalog: EMPTY_KIRO_CATALOG,
    health: { state: 'degraded', reason: 'failed', detail: 'boom', retryable: true }
  }

  it('discovers once, re-discovers on force, and keeps the last good catalog through a failure', async () => {
    const results = [ok(['auto', 'a']), failed]
    let calls = 0
    const changes: KiroCatalogResult[] = []
    const store = createKiroCatalogStore({
      discover: async () => results[calls++],
      onChange: (r) => void changes.push(r)
    })

    await store.list()
    await store.list()
    expect(calls).toBe(1)

    const after = await store.list(true)
    expect(calls).toBe(2)
    expect(after.catalog.models.map((m) => m.id)).toEqual(['auto', 'a'])
    expect(after.health).toMatchObject({ state: 'degraded', detail: 'boom' })
    expect(changes).toHaveLength(2)
  })

  it('asks again after a retryable failure, but not after a permanent one', async () => {
    let calls = 0
    const retryable = createKiroCatalogStore({ discover: async () => (calls++, failed) })
    await retryable.list()
    await retryable.list()
    expect(calls).toBe(2)

    calls = 0
    const permanent = createKiroCatalogStore({
      discover: async () => (calls++, { ...failed, health: { ...failed.health, retryable: false } })
    })
    await permanent.list()
    await permanent.list()
    expect(calls).toBe(1)
  })

  it('merges a live session’s options without taking its selection as the default', async () => {
    const changes: KiroCatalogResult[] = []
    const store = createKiroCatalogStore({
      discover: async () => ok(['auto', 'a']),
      onChange: (r) => void changes.push(r)
    })
    await store.list()
    const { configOptions } = createdResult(discoveryFixture())
    const live = configOptions.map((o) =>
      o.id === 'model' ? { ...o, currentValue: 'claude-sonnet-4.5' } : o
    ) as SessionConfigOption[]

    store.applyLive(live)
    expect(store.current()?.catalog.models).toHaveLength(9)
    expect(store.current()?.catalog.defaultModel).toBe('auto')
    expect(changes).toHaveLength(2)

    // The same options again change nothing and push nothing.
    store.applyLive(live)
    expect(changes).toHaveLength(2)
  })
})
