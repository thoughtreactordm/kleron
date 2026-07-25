import { ipcMain } from 'electron'
import type { ArtifactVersionRef } from '../../shared/artifacts'
import { artifactStoreService } from '../services/artifacts/ArtifactStoreService'

/**
 * Register the renderer-facing artifact read channels. Writes stay in main —
 * artifacts are ingested by the `kleron_create_artifact` tool (WS14-2), not by
 * the renderer.
 */
export function registerArtifactHandlers(): void {
  ipcMain.handle('artifacts:list', () => artifactStoreService.list())

  ipcMain.handle('artifacts:get', (_event, id: string) => artifactStoreService.get(id))

  ipcMain.handle('artifacts:readVersion', (_event, id: string, version?: ArtifactVersionRef) =>
    artifactStoreService.readVersion(id, version ?? 'latest')
  )
}
