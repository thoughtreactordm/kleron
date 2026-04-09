// =============================================================================
// Phase X — Builder Mode — Preview IPC handlers (WS-A slice)
// =============================================================================
// Registers `builder:preview:*` channels that delegate to the
// PreviewSessionManager singleton. This file currently exposes only the
// `detectSupport` channel — the rest of the channels listed in WS-A
// §IPC channels land with their owning cards (mount, sleep/wake, etc.).
//
// Reference: WS-A — Preview Session Layer §IPC channels.
// =============================================================================

import { ipcMain } from 'electron'
import { getPreviewSessionManager } from '../builder/PreviewSessionManager'

export function registerBuilderPreviewHandlers(): void {
  const manager = getPreviewSessionManager()

  ipcMain.handle('builder:preview:detectSupport', async (_event, projectRoot: string) => {
    return manager.detectSupport(projectRoot)
  })
}
