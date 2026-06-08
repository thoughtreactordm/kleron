import { ipcMain } from 'electron'

import { detectCapabilities } from '../services/CapabilityService'

export function registerCapabilityHandlers(): void {
  // Cached probe — returns immediately after the first detection.
  ipcMain.handle('capabilities:detect', () => detectCapabilities(false))
  // Forced re-probe — e.g. after the user installs a CLI mid-session.
  ipcMain.handle('capabilities:refresh', () => detectCapabilities(true))
}
