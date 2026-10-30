import { afterEach, describe, expect, it } from 'vitest'
import type { FamiliarStore } from '../store'
import { openStore, seedAccess, type AccessFixture } from './storeHarness'
import type { Chain, WorkstreamOwnership } from '../../../shared/familiar/types'

function projectAccess(over: Partial<AccessFixture> = {}): AccessFixture {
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
    accessId: 'm1',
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

describe('chains store', () => {
  it('round-trips an access’s checks and human labels', () => {
    const store = fresh()
    const { access } = seedAccess(
      store,
      projectAccess({ checks: ['npm run lint'], humanLabels: ['design'] })
    )
    expect(store.getAccess('m1')).toEqual(access)
  })
})

describe('FamiliarStore: chain notes', () => {
  it('keeps handoff notes to their chain, and every other note access-wide', () => {
    const store = fresh()
    seedAccess(store, projectAccess())
    store.insertOwnership(ownership())
    store.insertChain(chain())
    store.insertChain(chain({ id: 'c2', createdAt: 21 }))
    store.addNote({ id: 'n1', accessId: 'm1', body: 'plain', createdAt: 1 })
    store.addNote({
      id: 'n2',
      accessId: 'm1',
      body: 'learned in a chain',
      createdAt: 2,
      chainId: 'c1',
      taskId: 'WS31-39'
    })
    store.addNote({
      id: 'n3',
      accessId: 'm1',
      body: 'next step: wire IPC',
      createdAt: 3,
      chainId: 'c1',
      taskId: 'WS31-39',
      handoff: true
    })
    expect(store.listNotes('m1').map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(store.listNotes('m1', { chainId: 'c2' }).map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(store.listNotes('m1', { chainId: 'c1' })).toEqual([
      { id: 'n1', accessId: 'm1', body: 'plain', createdAt: 1 },
      {
        id: 'n2',
        accessId: 'm1',
        body: 'learned in a chain',
        createdAt: 2,
        chainId: 'c1',
        taskId: 'WS31-39'
      },
      {
        id: 'n3',
        accessId: 'm1',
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
  it('round-trips ownerships and lists them by access and status, newest first', () => {
    const store = fresh()
    seedAccess(store, projectAccess())
    const full = ownership({
      filter: { labels: ['p2.4'], excludeLabels: ['verification'] },
      runWindow: 'outside-working-hours',
      capUsd: 5
    })
    store.insertOwnership(full)
    store.insertOwnership(ownership({ id: 'o2', workstream: 'WS9', createdAt: 11 }))
    expect(store.getOwnership('o1')).toEqual(full)
    expect(store.listOwnerships().map((o) => o.id)).toEqual(['o2', 'o1'])
    expect(store.listOwnerships({ accessId: 'other' })).toEqual([])
    store.releaseOwnership('o2')
    expect(store.listOwnerships({ status: 'active' }).map((o) => o.id)).toEqual(['o1'])
  })

  it('refuses a second active ownership of a workstream in a project', () => {
    const store = fresh()
    seedAccess(store, projectAccess())
    store.insertOwnership(ownership())
    expect(() => store.insertOwnership(ownership({ id: 'o2' }))).toThrow()
    store.releaseOwnership('o1')
    store.insertOwnership(ownership({ id: 'o2' }))
    expect(store.getOwnership('o2')?.status).toBe('active')
  })

  it('round-trips chains, patches them and their steps, and lists by ownership and status', () => {
    const store = fresh()
    seedAccess(store, projectAccess())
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
    seedAccess(store, projectAccess())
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

  it('cascades an access delete to its ownerships, chains and chain notes', () => {
    const store = fresh()
    seedAccess(store, projectAccess())
    store.insertOwnership(ownership())
    store.insertChain(chain())
    store.addNote({
      id: 'n1',
      accessId: 'm1',
      body: 'handoff',
      createdAt: 1,
      chainId: 'c1',
      handoff: true
    })
    expect(store.deleteAccess('m1')).toBe(true)
    expect(store.getOwnership('o1')).toBeNull()
    expect(store.getChain('c1')).toBeNull()
    expect(store.listNotes('m1', { chainId: 'c1' })).toEqual([])
  })
})
