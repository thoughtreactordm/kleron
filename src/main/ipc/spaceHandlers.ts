// Space registry IPC (WS35-1): spaces:list / upsert / setPinned / setFamiliarsOff / reorderPins /
// rename / remove / reveal. Every change broadcasts `spaces:changed` so each
// window's mirror (useSpacesStrip) re-reads the list.
import { existsSync } from 'fs'
import { shell } from 'electron'
import { store } from '../store'
import { createSpaceRegistry } from '../services/spaceRegistry'
import { broadcast } from '../services/windowBroadcast'
import { getMainWindow } from '../window/WindowManager'
import { setSpaceEntriesSource, setSpaceStatusReports } from '../kleron-tools/spaces'
import {
  localPath,
  sameLocation,
  type PersistedLiveSpaces,
  type SpaceEntry,
  type SpaceId,
  type SpaceStatusReport,
  type SpaceUpsert
} from '../../shared/spaces'
import { handleIpc, onIpcMessage } from './typedIpc'

const registry = createSpaceRegistry(store)

function changed<T>(result: T): T {
  broadcast('spaces:changed')
  return result
}

/** The registered space at this kind + location, without recording an open. */
export function findSpaceId(input: Pick<SpaceUpsert, 'kind' | 'location'>): SpaceId | null {
  return (
    registry.list().find((e) => e.kind === input.kind && sameLocation(e.location, input.location))
      ?.id ?? null
  )
}

/**
 * Record that main opened a space (WS35-9): bumps or mints its registry entry,
 * whose id becomes the live space's id. The renderer's own `recordSpace` after
 * an open finds the same entry.
 */
export function recordSpaceOpen(input: SpaceUpsert): SpaceEntry {
  return changed(registry.upsert(input))
}

/**
 * The live set saved at the last quit (WS35-18, H26), and the legacy
 * `activeProject` pointer a build before it left, for the boot restore.
 */
export function savedLiveSpaces(): {
  saved: PersistedLiveSpaces | null
  activeProject: string | null
} {
  return {
    saved: (store.get('liveSpaces') as PersistedLiveSpaces | null) ?? null,
    activeProject: (store.get('activeProject') as string | null) ?? null
  }
}

/** Save the live set for the next launch. */
export function saveLiveSpaces(live: PersistedLiveSpaces): void {
  store.set('liveSpaces', live)
}

/** The registered space with this id, if any. */
export function getSpaceEntry(id: SpaceId): SpaceEntry | null {
  return registry.list().find((e) => e.id === id) ?? null
}

/** Display name of the registered local space matching `folderPath`, if any. */
export function findSpaceNameByPath(folderPath: string): string | null {
  const match = registry
    .list()
    .find((e) => sameLocation(e.location, { type: 'local', path: folderPath }))
  return match?.name?.trim() || null
}

/** Whether Suspend parked this space (H24). False for an unknown id. */
export function isSpaceSuspended(id: SpaceId): boolean {
  return registry.list().find((e) => e.id === id)?.suspended === true
}

/**
 * Park a space after Suspend, or drop it back to Inactive (H24). A space no
 * longer in the registry (removed while it was live) is left alone.
 */
export function setSpaceSuspended(id: SpaceId, suspended: boolean): void {
  const entry = registry.list().find((e) => e.id === id)
  if (!entry || (entry.suspended === true) === suspended) return
  changed(registry.setSuspended(id, suspended))
}

export function registerSpaceHandlers(): void {
  // Hub-chat tools name their space through the registry (spec-hub H30).
  setSpaceEntriesSource(() => registry.list())
  // Migrate the old recents lists at startup, before any window asks.
  try {
    registry.migrate()
  } catch (err) {
    console.error('[spaces] migrating recent projects into the space registry failed:', err)
  }

  handleIpc('spaces:list', () => registry.list())
  // The live spaces' status, for `kleron_spaces_list` (WS35-23). The Hub lives
  // in the main window only, so only its report counts.
  onIpcMessage('spaces:set-status', (event, reports: SpaceStatusReport[]) => {
    if (event.sender !== getMainWindow()?.webContents) return
    if (Array.isArray(reports)) setSpaceStatusReports(reports)
  })
  handleIpc('spaces:upsert', (_event, input: SpaceUpsert) => changed(registry.upsert(input)))
  handleIpc('spaces:setPinned', (_event, id: string, pinned: boolean) =>
    changed(registry.setPinned(id, pinned))
  )
  handleIpc('spaces:setFamiliarsOff', (_event, id: string, off: boolean) =>
    changed(registry.setFamiliarsOff(id, off))
  )
  handleIpc('spaces:reorderPins', (_event, ids: string[]) => changed(registry.reorderPins(ids)))
  handleIpc('spaces:rename', (_event, id: string, name: string) =>
    changed(registry.rename(id, name))
  )
  handleIpc('spaces:remove', (_event, id: string) => changed(registry.remove(id)))
  // By id, not path: only a registered space's own folder can be revealed, and
  // it needn't be inside the open workspace (fs:reveal's limit).
  handleIpc('spaces:reveal', (_event, id: string) => {
    const entry = registry.list().find((e) => e.id === id)
    if (!entry) throw new Error(`No space with id "${id}".`)
    const path = localPath(entry)
    if (!path) throw new Error(`${entry.name} isn't on this machine.`)
    if (!existsSync(path)) throw new Error(`${path} no longer exists.`)
    shell.showItemInFolder(path)
  })
}
