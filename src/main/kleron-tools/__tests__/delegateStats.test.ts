import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RouteLogStore, type RouteLogDb, type RouteLogRow } from '../../services/delegate/routeLog'

const h = vi.hoisted(() => ({ store: null as unknown, fail: false }))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced', onChange: () => () => {} }
}))
vi.mock('../../services/delegate/routeLogDb', () => ({
  routeLogStore: () => {
    if (h.fail) throw new Error('database is locked')
    return h.store
  }
}))

import type { KleronToolContext } from '../core'
import { delegateStats } from '../delegate'
import type { KleronToolGateInput } from '../gate'

const DAY = 86_400_000
const SECRET = 'rotate the billing key'
let store: RouteLogStore
let seq = 0

function add(over: Partial<RouteLogRow>, times = 1): void {
  for (let i = 0; i < times; i++) {
    store.insert({
      id: `r${++seq}`,
      createdAt: Date.now(),
      projectId: null,
      convId: 'c',
      jobId: `j${seq}`,
      source: 'explicit',
      decisionTransport: null,
      decisionMs: null,
      decisionCostUsd: null,
      taskClass: null,
      complexity: null,
      flags: [],
      confidence: null,
      baseTier: null,
      finalTier: null,
      model: 'ollama:a',
      hops: [],
      outcome: 'success',
      costUsd: 0,
      costUnknown: false,
      durationMs: 1000,
      promptHead: SECRET,
      jobKind: 'patch',
      firstPass: true,
      checked: true,
      checksPassed: true,
      calls: 2,
      inputTokens: 900,
      outputTokens: 80,
      lengthCapped: false,
      ...over
    })
  }
}

async function stats(args: object = {}): Promise<Record<string, unknown>[]> {
  const reply = await delegateStats.handler(args as never, {} as KleronToolContext)
  expect(reply.isError).toBe(false)
  expect(reply.content).not.toContain(SECRET)
  return JSON.parse(reply.content)
}

beforeEach(() => {
  const db = new DatabaseSync(':memory:')
  const sql = join(__dirname, '../../services/delegate/sql')
  for (const file of readdirSync(sql).sort()) db.exec(readFileSync(join(sql, file), 'utf8'))
  store = new RouteLogStore(db as unknown as RouteLogDb)
  h.store = store
  h.fail = false
})

describe('kleron_delegate_stats', () => {
  it('is empty when no job has finished', async () => {
    expect(await stats()).toEqual([])
  })

  it('gives a first-pass rate from five checked jobs on', async () => {
    add({}, 3)
    add({ firstPass: false, lengthCapped: true })
    expect(await stats()).toEqual([
      {
        model: 'ollama:a',
        jobKind: 'patch',
        jobs: 4,
        checked: 4,
        firstPassRate: null,
        medianDurationMs: 1000,
        medianInputTokens: 900,
        medianOutputTokens: 80,
        lengthCapped: 1
      }
    ])
    add({ firstPass: false })
    expect((await stats())[0]).toMatchObject({ checked: 5, firstPassRate: 0.6 })
  })

  it('says when no checks are configured instead of giving a rate', async () => {
    add({ firstPass: false, checked: null, checksPassed: null }, 6)
    add({ jobKind: 'digest', firstPass: null, checked: null, checksPassed: null }, 6)
    const rows = await stats()
    expect(rows.find((r) => r.jobKind === 'patch')).toMatchObject({
      checked: 0,
      firstPassRate: null,
      checks: 'No checks configured'
    })
    // A read-only job has nothing to check.
    expect(rows.find((r) => r.jobKind === 'digest')).not.toHaveProperty('checks')
    add({})
    expect((await stats()).some((r) => 'checks' in r)).toBe(false)
  })

  it('looks back 30 days unless told otherwise, and never past a year', async () => {
    add({ model: 'ollama:recent' })
    add({ model: 'ollama:old', createdAt: Date.now() - 40 * DAY })
    add({ model: 'ollama:ancient', createdAt: Date.now() - 400 * DAY })
    const models = async (days?: number): Promise<unknown[]> =>
      (await stats({ days })).map((r) => r.model)
    expect(await models()).toEqual(['ollama:recent'])
    expect(await models(60)).toEqual(['ollama:old', 'ollama:recent'])
    expect(await models(9999)).toEqual(['ollama:old', 'ollama:recent'])
    expect(await models(-5)).toEqual(['ollama:recent'])
  })

  it('filters by model and kind', async () => {
    add({})
    add({ jobKind: 'digest' })
    add({ model: 'claude:haiku' })
    expect(await stats({ model: 'ollama:a', jobKind: 'digest' })).toHaveLength(1)
    expect(await stats({ model: 'ollama:a' })).toHaveLength(2)
    expect(await stats({ jobKind: 'patch' })).toHaveLength(2)
  })

  it('reports a database that cannot be read', async () => {
    h.fail = true
    const reply = await delegateStats.handler({} as never, {} as KleronToolContext)
    expect(reply).toMatchObject({ isError: true })
    expect(reply.content).toContain('database is locked')
  })

  it('is offered only while delegation is on', () => {
    const gate = (delegatorEnabled: boolean): boolean =>
      delegateStats.gate({
        modeSelected: true,
        transport: 'stream-session',
        delegatorEnabled
      } as KleronToolGateInput)
    expect([gate(true), gate(false)]).toEqual([true, false])
  })
})
