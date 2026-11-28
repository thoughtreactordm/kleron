import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonFileStore } from '../../store/JsonFileStore'
import { appStoreFields, defaults } from '../../store/schema'
import { createSpaceRegistry, type SpaceRegistry } from '../spaceRegistry'
import { liveSpaceId, localSpaces } from '../../../shared/spaces'

let dir: string
let file: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-spaces-'))
  file = path.join(dir, 'kleron-config.json')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const openStore = (): JsonFileStore<typeof defaults> =>
  new JsonFileStore(file, defaults, appStoreFields)

function seed(data: Record<string, unknown>): void {
  fs.writeFileSync(file, JSON.stringify(data))
}

/** A registry with predictable ids and a clock that ticks a minute per call. */
function registryOn(store = openStore()): SpaceRegistry {
  let n = 0
  let t = Date.parse('2026-11-13T12:00:00.000Z')
  return createSpaceRegistry(store, {
    newId: () => `id-${++n}`,
    now: () => new Date((t += 60_000)).toISOString()
  })
}

const day = (d: number): string => `2026-11-${String(d).padStart(2, '0')}T00:00:00.000Z`

describe('space registry migration', () => {
  it('starts empty with no old lists, and marks itself migrated', () => {
    const store = openStore()
    expect(registryOn(store).list()).toEqual([])
    expect(store.get('spacesMigrated')).toBe(true)
  })

  it('folds both lists in, keeping lastOpened, newest first', () => {
    seed({
      recentProjects: [
        { path: '/code/kleron', name: 'kleron', lastOpened: day(10) },
        { path: '/code/oscine', name: 'oscine', lastOpened: day(2) }
      ],
      recentWorkspaces: [
        { path: '/code/kleron/.kleron-workspace.json', name: 'Kleron WS', lastOpened: day(5) }
      ]
    })
    const list = registryOn().list()
    expect(list.map((e) => [e.kind, e.name, e.lastOpened])).toEqual([
      ['project', 'kleron', day(10)],
      ['workspace', 'Kleron WS', day(5)],
      ['project', 'oscine', day(2)]
    ])
    expect(list.every((e) => e.location.type === 'local' && !e.pinned)).toBe(true)
    expect(new Set(list.map((e) => e.id)).size).toBe(3)
  })

  it('merges a path listed twice, within or across the lists, into one space', () => {
    seed({
      recentProjects: [
        { path: '/code/a', name: 'a-old', lastOpened: day(1) },
        { path: '/code/a', name: 'a', lastOpened: day(3) },
        { path: '/code/b', name: 'b', lastOpened: day(2) }
      ],
      recentWorkspaces: [{ path: '/code/b', name: 'b-ws', lastOpened: day(4) }]
    })
    const list = registryOn().list()
    expect(list.map((e) => [e.kind, e.name, e.lastOpened])).toEqual([
      ['workspace', 'b-ws', day(4)],
      ['project', 'a', day(3)]
    ])
  })

  it('skips malformed legacy rows', () => {
    // A bare map: the real store's schema would drop a malformed key whole on load.
    const data = new Map<string, unknown>([
      ['recentProjects', [{ path: '/ok', name: 'ok', lastOpened: day(1) }, { path: 1 }]],
      ['recentWorkspaces', [null, { name: 'no path' }]]
    ])
    const raw = { get: (k: string) => data.get(k), set: (k: string, v: unknown) => data.set(k, v) }
    expect(
      createSpaceRegistry(raw)
        .list()
        .map((e) => e.name)
    ).toEqual(['ok'])
  })

  it('is idempotent and leaves the old keys in place', () => {
    seed({ recentProjects: [{ path: '/code/a', name: 'a', lastOpened: day(1) }] })
    const store = openStore()
    const first = registryOn(store).list()
    const again = registryOn(openStore())
    again.migrate()
    expect(again.list()).toEqual(first)
    expect(openStore().get('recentProjects')).toHaveLength(1)
  })

  it('does not bring a removed space back from the old keys', () => {
    seed({ recentProjects: [{ path: '/code/a', name: 'a', lastOpened: day(1) }] })
    const registry = registryOn()
    registry.remove(registry.list()[0].id)
    expect(registryOn(openStore()).list()).toEqual([])
  })

  it('merges into a registry that already has entries without duplicating them', () => {
    seed({
      spaces: [
        {
          id: 'keep',
          kind: 'project',
          name: 'renamed',
          location: { type: 'local', path: '/code/a' },
          pinned: true,
          pinOrder: 0,
          lastOpened: day(9)
        }
      ],
      recentProjects: [
        { path: '/code/a', name: 'a', lastOpened: day(1) },
        { path: '/code/b', name: 'b', lastOpened: day(2) }
      ]
    })
    const list = registryOn().list()
    expect(list.map((e) => [e.id, e.name])).toEqual([
      ['keep', 'renamed'],
      ['id-1', 'b']
    ])
  })
})

describe('space registry operations', () => {
  it('upsert adds a space once and bumps lastOpened on reopen, keeping id and name', () => {
    const registry = registryOn()
    const location = { type: 'local', path: '/code/a' } as const
    const added = registry.upsert({ kind: 'project', name: 'a', location })
    registry.rename(added.id, 'Alpha')
    const reopened = registry.upsert({ kind: 'project', name: 'a', location })
    expect(reopened.id).toBe(added.id)
    expect(reopened.name).toBe('Alpha')
    expect(reopened.lastOpened > added.lastOpened).toBe(true)
    expect(registry.list()).toHaveLength(1)
  })

  it('is uncapped', () => {
    const registry = registryOn()
    for (let i = 0; i < 25; i++) {
      registry.upsert({
        kind: 'project',
        name: `p${i}`,
        location: { type: 'local', path: `/p${i}` }
      })
    }
    expect(registry.list()).toHaveLength(25)
    expect(registry.list()[0].name).toBe('p24')
  })

  it('keeps the id across a rename and persists it', () => {
    const registry = registryOn()
    const { id } = registry.upsert({
      kind: 'project',
      name: 'kleron',
      location: { type: 'local', path: '/code/kleron' }
    })
    expect(registry.rename(id, '  Kleron  ')).toMatchObject({ id, name: 'Kleron' })
    expect(registryOn(openStore()).list()).toMatchObject([{ id, name: 'Kleron' }])
    expect(() => registry.rename(id, '   ')).toThrow()
    expect(() => registry.rename('nope', 'x')).toThrow()
  })

  it('pins take the next slot, unpinning closes the gap, reorder sets the order', () => {
    const registry = registryOn()
    const ids = ['a', 'b', 'c', 'd'].map(
      (name) =>
        registry.upsert({ kind: 'project', name, location: { type: 'local', path: `/${name}` } }).id
    )
    const [a, b, c, d] = ids
    registry.setPinned(a, true)
    registry.setPinned(b, true)
    registry.setPinned(c, true)
    const slots = (): Record<string, number | undefined> =>
      Object.fromEntries(registry.list().map((e) => [e.name, e.pinOrder]))
    expect(slots()).toEqual({ a: 0, b: 1, c: 2, d: undefined })

    registry.setPinned(b, false)
    expect(slots()).toEqual({ a: 0, b: undefined, c: 1, d: undefined })
    expect(registry.list().find((e) => e.id === b)).not.toHaveProperty('pinOrder')

    registry.setPinned(d, true)
    expect(slots()).toEqual({ a: 0, b: undefined, c: 1, d: 2 })

    // Unpinned and unknown ids are ignored; pins left out follow in their order.
    registry.reorderPins([d, b, 'ghost', a])
    expect(slots()).toEqual({ a: 1, b: undefined, c: 2, d: 0 })

    // Pinning twice keeps the slot.
    registry.setPinned(d, true)
    expect(slots().d).toBe(0)

    // Removing a pinned space closes its slot.
    registry.remove(d)
    expect(slots()).toEqual({ a: 0, b: undefined, c: 1 })
  })

  it('Suspend parks a space until it is opened again or closed (H24)', () => {
    const registry = registryOn()
    const location = { type: 'local', path: '/code/a' } as const
    const { id } = registry.upsert({ kind: 'project', name: 'a', location })
    expect(registry.setSuspended(id, true)).toMatchObject({ id, suspended: true })
    expect(registryOn(openStore()).list()).toMatchObject([{ id, suspended: true }])

    // Reopening resumes it.
    registry.upsert({ kind: 'project', name: 'a', location })
    expect(registry.list()[0]).not.toHaveProperty('suspended')

    // Closing a parked space drops it back to Inactive.
    registry.setSuspended(id, true)
    registry.setSuspended(id, false)
    expect(registry.list()[0]).not.toHaveProperty('suspended')
    expect(() => registry.setSuspended('nope', true)).toThrow()
  })

  it('keeps Familiars off in a space until switched back on, across reopens', () => {
    const registry = registryOn()
    const location = { type: 'local', path: '/code/a' } as const
    const { id } = registry.upsert({ kind: 'project', name: 'a', location })
    expect(registry.list()[0]).not.toHaveProperty('familiarsOff')
    expect(registry.setFamiliarsOff(id, true)).toMatchObject({ id, familiarsOff: true })
    registry.upsert({ kind: 'project', name: 'a', location })
    expect(registryOn(openStore()).list()).toMatchObject([{ id, familiarsOff: true }])
    registry.setFamiliarsOff(id, false)
    expect(registry.list()[0]).not.toHaveProperty('familiarsOff')
  })

  it('remove forgets a space and ignores unknown ids', () => {
    const registry = registryOn()
    const { id } = registry.upsert({
      kind: 'workspace',
      name: 'w',
      location: { type: 'local', path: '/w/.kleron-workspace.json' }
    })
    registry.remove('nope')
    expect(registry.list()).toHaveLength(1)
    registry.remove(id)
    expect(registry.list()).toEqual([])
  })
})

describe('derived space state', () => {
  const store = (): SpaceRegistry => registryOn()

  it('the live space is the open workspace file, else the open project folder', () => {
    const registry = store()
    const project = registry.upsert({
      kind: 'project',
      name: 'k',
      location: { type: 'local', path: '/k' }
    })
    const workspace = registry.upsert({
      kind: 'workspace',
      name: 'K',
      location: { type: 'local', path: '/k/.kleron-workspace.json' }
    })
    const entries = registry.list()
    expect(liveSpaceId(entries, null, null)).toBeNull()
    expect(liveSpaceId(entries, '/k', null)).toBe(project.id)
    expect(liveSpaceId(entries, '/k', '/k/.kleron-workspace.json')).toBe(workspace.id)
    expect(liveSpaceId(entries, '/elsewhere', null)).toBeNull()
  })

  it('localSpaces flattens one kind for path-based lists', () => {
    const registry = store()
    registry.upsert({ kind: 'project', name: 'k', location: { type: 'local', path: '/k' } })
    registry.upsert({ kind: 'workspace', name: 'W', location: { type: 'local', path: '/w.json' } })
    expect(localSpaces(registry.list(), 'project')).toEqual([
      expect.objectContaining({ kind: 'project', name: 'k', path: '/k' })
    ])
  })
})
