import { afterEach, describe, expect, it } from 'vitest'
import { FamiliarStore, type FamiliarDb } from '../store'
import { migrate, open, openStore } from './storeHarness'
import type { Chain, Mandate, WorkstreamOwnership } from '../../../shared/familiar/types'

function mandate(over: Partial<Mandate> = {}): Mandate {
  return {
    id: 'm1',
    name: 'Kleron',
    kind: 'project',
    projectRoot: '/repo',
    status: 'active',
    body: '',
    schedule: null,
    allowance: { runsPerDay: 4, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    agent: null,
    routingProfile: null,
    tierOverrides: {},
    channels: ['desktop'],
    checks: [],
    approvedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

function ownership(over: Partial<WorkstreamOwnership> = {}): WorkstreamOwnership {
  return {
    id: 'o1',
    mandateId: 'm1',
    projectRoot: '/repo',
    workstream: 'WS31',
    runWindow: 'any',
    status: 'active',
    createdAt: 10,
    ...over
  }
}

function chain(over: Partial<Chain> = {}): Chain {
  return {
    id: 'c1',
    ownershipId: 'o1',
    base: { branch: '0-27-0/integration', sha: 'abc' },
    phaseBranch: 'familiar/ws31-1',
    baseline: null,
    status: 'running',
    steps: [],
    coordinatorTurns: 0,
    createdAt: 20,
    ...over
  }
}

const closers: (() => void)[] = []

function fresh(): FamiliarStore {
  const { db, store } = openStore()
  closers.push(() => db.close())
  return store
}

afterEach(() => {
  while (closers.length) closers.pop()!()
})

describe('chains migration', () => {
  it('keeps notes written before it, and they still reach the mandate’s prompt', () => {
    const db = open()
    closers.push(() => db.close())
    migrate(db, '006_mandate_agent.sql')
    db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, allowance, created_at, updated_at)
       VALUES ('m1', 'Kleron', 'project', '/repo', 'active', '{}', 1, 1)`
    ).run()
    db.prepare(
      `INSERT INTO notes (id, mandate_id, body, created_at) VALUES ('n1', 'm1', 'CI flakes', 5)`
    ).run()
    migrate(db)
    const store = new FamiliarStore(db as unknown as FamiliarDb)
    expect(store.listNotes('m1')).toEqual([
      { id: 'n1', mandateId: 'm1', body: 'CI flakes', createdAt: 5 }
    ])
    // The mandate gains an empty checks list and no human labels.
    const m = store.getMandate('m1')
    expect(m?.checks).toEqual([])
    expect(m?.humanLabels).toBeUndefined()
  })

  it('round-trips a mandate’s checks and human labels', () => {
    const store = fresh()
    store.saveMandate(mandate({ checks: ['npm run lint'], humanLabels: ['design'] }))
    expect(store.getMandate('m1')).toEqual({
      ...mandate({ checks: ['npm run lint'], humanLabels: ['design'] }),
      directiveId: 'dir_m1'
    })
  })
})

describe('FamiliarStore: chain notes', () => {
  it('keeps handoff notes to their chain, and every other note mandate-wide', () => {
    const store = fresh()
    store.saveMandate(mandate())
    store.insertOwnership(ownership())
    store.insertChain(chain())
    store.insertChain(chain({ id: 'c2', createdAt: 21 }))
    store.addNote({ id: 'n1', mandateId: 'm1', body: 'plain', createdAt: 1 })
    store.addNote({
      id: 'n2',
      mandateId: 'm1',
      body: 'learned in a chain',
      createdAt: 2,
      chainId: 'c1',
      taskId: 'WS31-39'
    })
    store.addNote({
      id: 'n3',
      mandateId: 'm1',
      body: 'next step: wire IPC',
      createdAt: 3,
      chainId: 'c1',
      taskId: 'WS31-39',
      handoff: true
    })
    expect(store.listNotes('m1').map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(store.listNotes('m1', { chainId: 'c2' }).map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(store.listNotes('m1', { chainId: 'c1' })).toEqual([
      { id: 'n1', mandateId: 'm1', body: 'plain', createdAt: 1 },
      {
        id: 'n2',
        mandateId: 'm1',
        body: 'learned in a chain',
        createdAt: 2,
        chainId: 'c1',
        taskId: 'WS31-39'
      },
      {
        id: 'n3',
        mandateId: 'm1',
        body: 'next step: wire IPC',
        createdAt: 3,
        chainId: 'c1',
        taskId: 'WS31-39',
        handoff: true
      }
    ])
  })
})

describe('FamiliarStore: ownerships and chains', () => {
  it('round-trips ownerships and lists them by mandate and status, newest first', () => {
    const store = fresh()
    store.saveMandate(mandate())
    const full = ownership({
      filter: { labels: ['p2.4'], excludeLabels: ['verification'] },
      runWindow: 'outside-working-hours',
      capUsd: 5
    })
    store.insertOwnership(full)
    store.insertOwnership(ownership({ id: 'o2', workstream: 'WS9', createdAt: 11 }))
    expect(store.getOwnership('o1')).toEqual(full)
    expect(store.listOwnerships().map((o) => o.id)).toEqual(['o2', 'o1'])
    expect(store.listOwnerships({ mandateId: 'other' })).toEqual([])
    store.releaseOwnership('o2')
    expect(store.listOwnerships({ status: 'active' }).map((o) => o.id)).toEqual(['o1'])
  })

  it('refuses a second active ownership of a workstream in a project', () => {
    const store = fresh()
    store.saveMandate(mandate())
    store.insertOwnership(ownership())
    expect(() => store.insertOwnership(ownership({ id: 'o2' }))).toThrow()
    store.releaseOwnership('o1')
    store.insertOwnership(ownership({ id: 'o2' }))
    expect(store.getOwnership('o2')?.status).toBe('active')
  })

  it('round-trips chains, patches them and their steps, and lists by ownership and status', () => {
    const store = fresh()
    store.saveMandate(mandate())
    store.insertOwnership(ownership())
    const step = { taskId: 'WS31-39', runIds: ['r1'], outcome: 'pending' as const, startedAt: 30 }
    store.insertChain(chain({ steps: [step] }))
    store.insertChain(chain({ id: 'c2', status: 'landed', landedAt: 99, createdAt: 21 }))
    expect(store.getChain('c1')).toEqual(chain({ steps: [step] }))

    expect(
      store.updateChain('c1', { status: 'waiting', waitReason: 'Quota', coordinatorTurns: 2 })
    ).toBe(true)
    expect(store.getChain('c1')).toMatchObject({ status: 'waiting', waitReason: 'Quota' })
    store.updateChain('c1', { status: 'running', waitReason: null })
    expect(store.getChain('c1')?.waitReason).toBeUndefined()
    expect(store.getChain('c1')?.coordinatorTurns).toBe(2)

    expect(
      store.updateChainStep('c1', 'WS31-39', { outcome: 'merged', mergedSha: 'def', endedAt: 40 })
    ).toBe(true)
    expect(store.getChain('c1')?.steps).toEqual([
      { ...step, outcome: 'merged', mergedSha: 'def', endedAt: 40 }
    ])
    expect(store.updateChainStep('c1', 'WS31-40', { outcome: 'failed' })).toBe(false)
    expect(store.updateChain('missing', { status: 'stopped' })).toBe(false)

    expect(store.listChains().map((c) => c.id)).toEqual(['c2', 'c1'])
    expect(store.listChains({ statuses: ['landed'] }).map((c) => c.id)).toEqual(['c2'])
    expect(store.listChains({ ownershipId: 'o1', limit: 1 }).map((c) => c.id)).toEqual(['c2'])
  })

  it('stops idle chains on release, and leaves a chain mid-step for the scheduler', () => {
    const store = fresh()
    store.saveMandate(mandate())
    store.insertOwnership(ownership())
    store.insertChain(chain({ id: 'running' }))
    store.insertChain(chain({ id: 'waiting', status: 'waiting', waitReason: 'Quota' }))
    store.insertChain(chain({ id: 'parked', status: 'parked' }))
    store.insertChain(chain({ id: 'landed', status: 'landed', landedAt: 5 }))
    expect(store.releaseOwnership('o1')).toBe(true)
    expect(store.releaseOwnership('o1')).toBe(false)
    const status = Object.fromEntries(store.listChains().map((c) => [c.id, c.status]))
    expect(status).toEqual({
      running: 'running',
      waiting: 'stopped',
      parked: 'stopped',
      landed: 'landed'
    })
    expect(store.getChain('waiting')?.waitReason).toBe('Released')
  })

  it('cascades a mandate delete to its ownerships, chains and chain notes', () => {
    const store = fresh()
    store.saveMandate(mandate())
    store.insertOwnership(ownership())
    store.insertChain(chain())
    store.addNote({
      id: 'n1',
      mandateId: 'm1',
      body: 'handoff',
      createdAt: 1,
      chainId: 'c1',
      handoff: true
    })
    expect(store.deleteMandate('m1')).toBe(true)
    expect(store.getOwnership('o1')).toBeNull()
    expect(store.getChain('c1')).toBeNull()
    expect(store.listNotes('m1', { chainId: 'c1' })).toEqual([])
  })
})
