/**
 * The space registry (WS35-1, spec-hub H4/H16/H19): every project and
 * workspace Kleron has opened, uncapped, kept until removed.
 *
 * Electron-free so vitest can drive it against a real JsonFileStore; the IPC
 * wiring and change broadcast live in `ipc/spaceHandlers.ts`.
 */
import { randomUUID } from 'crypto'
import type { RecentProject, RecentWorkspace } from '../store/schema'
import {
  sameLocation,
  type SpaceEntry,
  type SpaceKind,
  type SpaceUpsert
} from '../../shared/spaces'

/** The slice of the app store the registry needs. */
export interface RegistryStore {
  get(key: string): unknown
  set(key: string, value: unknown): void
}

export interface SpaceRegistryOptions {
  newId?: () => string
  now?: () => string
}

const SPACES_KEY = 'spaces'
const MIGRATED_KEY = 'spacesMigrated'

function isRecent(value: unknown): value is RecentProject | RecentWorkspace {
  const r = value as Partial<RecentProject> | null
  return !!r && typeof r.path === 'string' && typeof r.name === 'string'
}

function byLastOpened(a: SpaceEntry, b: SpaceEntry): number {
  return b.lastOpened.localeCompare(a.lastOpened)
}

/**
 * Pins take slots 0..n-1 in their current order, so a gap left by an unpin or
 * a remove never shows up as an empty strip slot.
 */
function compactPins(entries: SpaceEntry[]): SpaceEntry[] {
  const order = entries
    .filter((e) => e.pinned)
    .sort((a, b) => (a.pinOrder ?? Infinity) - (b.pinOrder ?? Infinity))
    .map((e) => e.id)
  return entries.map((e) => {
    if (e.pinned) return { ...e, pinOrder: order.indexOf(e.id) }
    if (e.pinOrder === undefined) return e
    const rest = { ...e }
    delete rest.pinOrder
    return rest
  })
}

/** The entry with an optional flag set, or without the key when it isn't. */
function withFlag(entry: SpaceEntry, key: 'suspended' | 'familiarsOff', on: boolean): SpaceEntry {
  if (on) return { ...entry, [key]: true }
  if (entry[key] === undefined) return entry
  const rest = { ...entry }
  delete rest[key]
  return rest
}

export interface SpaceRegistry {
  /** Fold the legacy recents lists in, once. Every other call runs it first. */
  migrate(): void
  /** Most recently opened first. */
  list(): SpaceEntry[]
  upsert(input: SpaceUpsert): SpaceEntry
  setPinned(id: string, pinned: boolean): SpaceEntry
  /** Park a space after Suspend, or drop it back to Inactive (H24). */
  setSuspended(id: string, suspended: boolean): SpaceEntry
  /** Stop or allow Familiars' automatic runs in a space. */
  setFamiliarsOff(id: string, off: boolean): SpaceEntry
  reorderPins(ids: string[]): SpaceEntry[]
  rename(id: string, name: string): SpaceEntry
  remove(id: string): void
}

export function createSpaceRegistry(
  store: RegistryStore,
  options: SpaceRegistryOptions = {}
): SpaceRegistry {
  const newId = options.newId ?? randomUUID
  const now = options.now ?? (() => new Date().toISOString())

  function read(): SpaceEntry[] {
    const raw = store.get(SPACES_KEY)
    return Array.isArray(raw) ? (raw as SpaceEntry[]) : []
  }

  function write(entries: SpaceEntry[]): SpaceEntry[] {
    const next = compactPins(entries).sort(byLastOpened)
    store.set(SPACES_KEY, next)
    return next
  }

  /**
   * Fold `recentProjects` and `recentWorkspaces` into the registry, keeping
   * `lastOpened`. Runs once: the flag stops a removed space coming back from
   * the old keys, which stay in place for one release. Merging by path also
   * makes a second run a no-op on its own. A path listed twice (within or
   * across the lists) becomes one space, the most recently opened listing's.
   */
  function migrate(): void {
    if (store.get(MIGRATED_KEY) === true) return
    const legacy = (key: string, kind: SpaceKind): (SpaceUpsert & { lastOpened: string })[] => {
      const raw = store.get(key)
      return (Array.isArray(raw) ? raw : []).filter(isRecent).map((r) => ({
        kind,
        name: r.name,
        location: { type: 'local', path: r.path },
        lastOpened: typeof r.lastOpened === 'string' ? r.lastOpened : new Date(0).toISOString()
      }))
    }
    const incoming = [
      ...legacy('recentProjects', 'project'),
      ...legacy('recentWorkspaces', 'workspace')
    ].sort((a, b) => b.lastOpened.localeCompare(a.lastOpened))

    const entries = read()
    for (const item of incoming) {
      if (entries.some((e) => sameLocation(e.location, item.location))) continue
      entries.push({ id: newId(), pinned: false, ...item })
    }
    write(entries)
    store.set(MIGRATED_KEY, true)
  }

  function entries(): SpaceEntry[] {
    migrate()
    return read()
  }

  function update(id: string, change: (entry: SpaceEntry) => SpaceEntry): SpaceEntry {
    const list = entries()
    const index = list.findIndex((e) => e.id === id)
    if (index < 0) throw new Error(`No space with id "${id}".`)
    list[index] = change(list[index])
    return write(list).find((e) => e.id === id)!
  }

  return {
    migrate,

    list(): SpaceEntry[] {
      return entries().sort(byLastOpened)
    },

    /**
     * Record an open: bumps `lastOpened` on the entry at that kind + location,
     * or adds one. An existing entry keeps its id, pin and name (a rename in
     * the Hub outlives the folder's basename). An open resumes a suspended
     * space, so it is no longer parked.
     */
    upsert(input: SpaceUpsert): SpaceEntry {
      const list = entries()
      const existing = list.find(
        (e) => e.kind === input.kind && sameLocation(e.location, input.location)
      )
      if (existing) {
        return update(existing.id, (e) => withFlag({ ...e, lastOpened: now() }, 'suspended', false))
      }
      const entry: SpaceEntry = {
        id: newId(),
        kind: input.kind,
        name: input.name,
        location: input.location,
        pinned: false,
        lastOpened: now()
      }
      write([...list, entry])
      return entry
    },

    /** Pinning takes the next free strip slot; unpinning closes the gap. */
    setPinned(id: string, pinned: boolean): SpaceEntry {
      const next = Math.max(-1, ...entries().map((e) => (e.pinned ? (e.pinOrder ?? 0) : -1))) + 1
      return update(id, (e) => {
        if (e.pinned === pinned) return e
        return pinned ? { ...e, pinned, pinOrder: next } : { ...e, pinned, pinOrder: undefined }
      })
    },

    setSuspended(id: string, suspended: boolean): SpaceEntry {
      return update(id, (e) => withFlag(e, 'suspended', suspended))
    },

    setFamiliarsOff(id: string, off: boolean): SpaceEntry {
      return update(id, (e) => withFlag(e, 'familiarsOff', off))
    },

    /**
     * Put the pins in `ids` order. Ids that aren't pinned are ignored; pins
     * left out keep their relative order after the listed ones.
     */
    reorderPins(ids: string[]): SpaceEntry[] {
      const list = entries()
      const pinned = list
        .filter((e) => e.pinned)
        .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
      const listed = ids.filter((id, i) => ids.indexOf(id) === i && pinned.some((e) => e.id === id))
      const order = [...listed, ...pinned.map((e) => e.id).filter((id) => !listed.includes(id))]
      return write(list.map((e) => (e.pinned ? { ...e, pinOrder: order.indexOf(e.id) } : e)))
    },

    rename(id: string, name: string): SpaceEntry {
      const trimmed = name.trim()
      if (!trimmed) throw new Error('A space needs a name.')
      return update(id, (e) => ({ ...e, name: trimmed }))
    },

    /** Forget a space. Its folder is untouched. Unknown ids are a no-op. */
    remove(id: string): void {
      const list = entries()
      if (list.some((e) => e.id === id)) write(list.filter((e) => e.id !== id))
    }
  }
}
