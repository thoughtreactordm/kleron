import { beforeEach, describe, expect, it } from 'vitest'
import type { SerializedDockview } from 'dockview-core'
import {
  hasPresetState,
  hasV3Snapshot,
  LAYOUT_MODE_KEY,
  LAYOUT_MODE_V2_PREFIX,
  LEGACY_V1_KEY,
  LEGACY_V2_KEY,
  modeKey,
  parseSnapshot,
  presetKey,
  presetStateKey,
  readLegacyLayout,
  readPresetState,
  readProjectPreset,
  readSnapshot,
  readStoredMode,
  readStoredPreset,
  removeLegacyKeys,
  removePresetState,
  removePresetStateEverywhere,
  snapshotKey,
  writePresetState,
  writeProjectPreset,
  writeSnapshot,
  writeStoredMode,
  writeStoredPreset
} from '../layoutStorage'

function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  const ls = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size
    }
  }
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true })
  return store
}

function snapshot(ids: string[]): SerializedDockview {
  return {
    grid: { root: {}, width: 800, height: 600, orientation: 0 },
    panels: Object.fromEntries(ids.map((id) => [id, { id }])),
    activeGroup: undefined
  } as unknown as SerializedDockview
}

describe('layoutStorage', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = installLocalStorage()
  })

  it('keys snapshots by mode and optional project path', () => {
    expect(snapshotKey('chat')).toBe('layout-state-v3:chat')
    expect(snapshotKey('editor')).toBe('layout-state-v3:editor')
    expect(snapshotKey('chat', '/proj')).toBe('layout-state-v3:chat:/proj')
    expect(presetKey('editor')).toBe('layout-preset-v1:editor')
  })

  it('round-trips a snapshot and reports v3 presence', () => {
    const state = snapshot(['chat:abc', 'explorer'])
    expect(hasV3Snapshot('chat')).toBe(false)
    expect(writeSnapshot('chat', state)).toBe(true)
    expect(hasV3Snapshot('chat')).toBe(true)
    expect(readSnapshot('chat')).toEqual(state)
    expect(readSnapshot('editor')).toBeNull()
  })

  it('keeps chat and editor snapshots independent, including per-project', () => {
    writeSnapshot('chat', snapshot(['chat:a']), '/p1')
    writeSnapshot('editor', snapshot(['terminal']), '/p1')
    writeSnapshot('chat', snapshot(['chat:b']), '/p2')

    expect(Object.keys(readSnapshot('chat', '/p1')?.panels ?? {})).toEqual(['chat:a'])
    expect(Object.keys(readSnapshot('editor', '/p1')?.panels ?? {})).toEqual(['terminal'])
    expect(Object.keys(readSnapshot('chat', '/p2')?.panels ?? {})).toEqual(['chat:b'])
    expect(readSnapshot('editor', '/p2')).toBeNull()
  })

  it('stores current mode and per-mode presets', () => {
    expect(readStoredMode()).toBeNull()
    writeStoredMode('editor')
    expect(readStoredMode()).toBe('editor')
    expect(store.get(LAYOUT_MODE_KEY)).toBe('editor')

    writeStoredPreset('chat', 'Standard')
    writeStoredPreset('editor', 'Agentic')
    expect(readStoredPreset('chat')).toBe('Standard')
    expect(readStoredPreset('editor')).toBe('Agentic')
  })

  it('maps legacy Orchestration preset names and state to Standard', () => {
    store.set('layout-preset-v1:chat', 'Orchestration')
    store.set('layout-preset-v1:chat:/p1', 'Orchestration')
    expect(readStoredPreset('chat')).toBe('Standard')
    expect(readProjectPreset('chat', '/p1')).toBe('Standard')

    store.set(presetStateKey('chat', 'Orchestration', '/p1'), JSON.stringify(snapshot(['wiki'])))
    expect(hasPresetState('chat', 'Standard', '/p1')).toBe(true)
    expect(readPresetState('chat', 'Standard', '/p1')).toEqual(snapshot(['wiki']))
    removePresetState('chat', 'Standard', '/p1')
    expect(hasPresetState('chat', 'Standard', '/p1')).toBe(false)
  })

  it('keeps preset state apart by mode, preset and project, and away from the live snapshot', () => {
    expect(presetStateKey('chat', 'a:b', '/p')).toBe('layout-preset-state-v1:chat:a%3Ab:/p')
    writePresetState('chat', 'Agentic', snapshot(['wiki']), '/p1')
    expect(readPresetState('chat', 'Agentic', '/p1')).toEqual(snapshot(['wiki']))
    expect(readPresetState('editor', 'Agentic', '/p1')).toBeNull()
    expect(readPresetState('chat', 'Minimal', '/p1')).toBeNull()
    expect(readPresetState('chat', 'Agentic', '/p2')).toBeNull()
    expect(hasV3Snapshot('chat', '/p1')).toBe(false)
    removePresetState('chat', 'Agentic', '/p1')
    expect(hasPresetState('chat', 'Agentic', '/p1')).toBe(false)
  })

  it('removes a preset name in every project without touching a longer name', () => {
    for (const path of [null, '/p1', '/p2']) writePresetState('chat', 'Mine', snapshot([]), path)
    writePresetState('chat', 'Mine 2', snapshot([]), '/p1')
    removePresetStateEverywhere('chat', 'Mine')
    expect([...store.keys()]).toEqual([presetStateKey('chat', 'Mine 2', '/p1')])
  })

  it('stores the active preset per project beside the global one', () => {
    writeStoredPreset('chat', 'Minimal')
    expect(readProjectPreset('chat', '/p1')).toBeNull()
    writeProjectPreset('chat', 'Agentic', '/p1')
    expect(readProjectPreset('chat', '/p1')).toBe('Agentic')
    expect(readStoredPreset('chat')).toBe('Minimal')
  })

  it('persists workspace mode per space and falls back to global layout-mode-v1', () => {
    expect(modeKey()).toBe(LAYOUT_MODE_KEY)
    expect(modeKey(null)).toBe(LAYOUT_MODE_KEY)
    expect(modeKey('space:a')).toBe(`${LAYOUT_MODE_V2_PREFIX}:space:a`)

    // Global fallback applies when a space has no v2 key yet.
    writeStoredMode('editor')
    expect(readStoredMode('space:a')).toBe('editor')
    expect(readStoredMode('space:b')).toBe('editor')

    // Per-space writes stay isolated from each other and from the global key.
    writeStoredMode('chat', 'space:a')
    expect(store.get(`${LAYOUT_MODE_V2_PREFIX}:space:a`)).toBe('chat')
    expect(store.get(LAYOUT_MODE_KEY)).toBe('editor')
    expect(readStoredMode('space:a')).toBe('chat')
    expect(readStoredMode('space:b')).toBe('editor')

    // Invalid per-space value falls back cleanly to the global key.
    store.set(`${LAYOUT_MODE_V2_PREFIX}:space:bad`, 'zen')
    expect(readStoredMode('space:bad')).toBe('editor')
  })

  it('reads draft `agent` keys as Editor Mode and rewrites them on persist', () => {
    store.set('layout-state-v3:agent', JSON.stringify(snapshot(['terminal'])))
    store.set('layout-preset-v1:agent', 'Agentic')
    store.set(LAYOUT_MODE_KEY, 'agent')

    expect(readStoredMode()).toBe('editor')
    expect(readStoredPreset('editor')).toBe('Agentic')
    expect(hasV3Snapshot('editor')).toBe(true)
    expect(Object.keys(readSnapshot('editor')?.panels ?? {})).toEqual(['terminal'])

    writeStoredMode('editor')
    writeStoredPreset('editor', 'Designer')
    writeSnapshot('editor', snapshot(['kanban']))

    expect(store.get(LAYOUT_MODE_KEY)).toBe('editor')
    expect(store.has('layout-state-v3:agent')).toBe(false)
    expect(store.has('layout-preset-v1:agent')).toBe(false)
    expect(store.get('layout-state-v3:editor')).toContain('kanban')
    expect(store.get('layout-preset-v1:editor')).toBe('Designer')
  })

  it('rejects unknown stored mode values', () => {
    store.set(LAYOUT_MODE_KEY, 'zen')
    expect(readStoredMode()).toBeNull()
  })

  it('returns false when a snapshot write throws', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota')
        },
        removeItem: () => {},
        clear: () => {},
        key: () => null,
        length: 0
      }
    })
    expect(writeSnapshot('chat', snapshot(['explorer']))).toBe(false)
  })

  describe('legacy v1/v2 read', () => {
    it('prefers a per-project v2 key over the global v2/v1 keys', () => {
      store.set(LEGACY_V1_KEY, JSON.stringify(snapshot(['chat'])))
      store.set(LEGACY_V2_KEY, JSON.stringify(snapshot(['chat', 'wiki'])))
      store.set(`${LEGACY_V2_KEY}:/p`, JSON.stringify(snapshot(['chat', 'explorer'])))

      const hit = readLegacyLayout('/p')
      expect(hit?.keys).toEqual([`${LEGACY_V2_KEY}:/p`])
      expect(Object.keys(parseSnapshot(hit!.raw)?.panels ?? {}).sort()).toEqual([
        'chat',
        'explorer'
      ])
    })

    it('falls back to global v2 then v1 when the project has no key', () => {
      store.set(LEGACY_V1_KEY, JSON.stringify(snapshot(['chat'])))
      store.set(LEGACY_V2_KEY, JSON.stringify(snapshot(['chat', 'git'])))

      const v2 = readLegacyLayout('/missing')
      expect(v2?.keys).toEqual([LEGACY_V2_KEY, LEGACY_V1_KEY])
      expect(Object.keys(parseSnapshot(v2!.raw)?.panels ?? {}).sort()).toEqual(['chat', 'git'])

      store.delete(LEGACY_V2_KEY)
      const v1 = readLegacyLayout('/missing')
      expect(v1?.keys).toEqual([LEGACY_V1_KEY])
    })

    it('does not inspect legacy keys when the caller already has v3 (idempotent seam)', () => {
      writeSnapshot('chat', snapshot(['chat:abc']))
      store.set(LEGACY_V2_KEY, JSON.stringify(snapshot(['chat'])))
      expect(hasV3Snapshot('chat')).toBe(true)
      // The storage module still *can* read legacy, but hydrate must not call
      // this path when v3 exists. Prove the two keys coexist.
      expect(readLegacyLayout()).not.toBeNull()
      expect(Object.keys(readSnapshot('chat')?.panels ?? {})).toEqual(['chat:abc'])
    })

    it('preserves legacy keys until removeLegacyKeys is called', () => {
      store.set(LEGACY_V2_KEY, '{"panels":{}}')
      const hit = readLegacyLayout()
      expect(store.has(LEGACY_V2_KEY)).toBe(true)
      removeLegacyKeys(hit!.keys)
      expect(store.has(LEGACY_V2_KEY)).toBe(false)
    })

    it('returns null for corrupt JSON via parseSnapshot without throwing', () => {
      expect(parseSnapshot('not-json')).toBeNull()
      expect(readLegacyLayout()).toBeNull()
    })
  })
})
