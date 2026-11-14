// Space registry IPC (WS35-1): spaces:list / upsert / setPinned / reorderPins /
// rename / remove. Every change broadcasts `spaces:changed` so each window's
// mirror (useSpacesStrip) re-reads the list.
import { ipcMain } from 'electron'
import { store } from '../store'
import { createSpaceRegistry } from '../services/spaceRegistry'
import { broadcast } from '../services/windowBroadcast'
import type { SpaceUpsert } from '../../shared/spaces'

const registry = createSpaceRegistry(store)

function changed<T>(result: T): T {
  broadcast('spaces:changed')
  return result
}

export function registerSpaceHandlers(): void {
  // Migrate the old recents lists at startup, before any window asks.
  try {
    registry.migrate()
  } catch (err) {
    console.error('[spaces] migrating recent projects into the space registry failed:', err)
  }

  ipcMain.handle('spaces:list', () => registry.list())
  ipcMain.handle('spaces:upsert', (_event, input: SpaceUpsert) => changed(registry.upsert(input)))
  ipcMain.handle('spaces:setPinned', (_event, id: string, pinned: boolean) =>
    changed(registry.setPinned(id, pinned))
  )
  ipcMain.handle('spaces:reorderPins', (_event, ids: string[]) =>
    changed(registry.reorderPins(ids))
  )
  ipcMain.handle('spaces:rename', (_event, id: string, name: string) =>
    changed(registry.rename(id, name))
  )
  ipcMain.handle('spaces:remove', (_event, id: string) => changed(registry.remove(id)))
}
