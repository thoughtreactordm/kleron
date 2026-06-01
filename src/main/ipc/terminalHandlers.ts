// =============================================================================
// Terminal IPC — terminal:* channels. Thin delegation layer over
// TerminalManager; all spawn/fallback/batching logic lives there.
// =============================================================================
// Extracted from src/main/index.ts. Channel strings, payload shapes, and the
// handle-vs-on split (spawn/listShells/interrupt/kill = handle; input/resize =
// on) are preserved exactly.
// =============================================================================

import { ipcMain } from 'electron'
import {
  listShells,
  spawnTerminal,
  writeTerminal,
  resizeTerminal,
  interruptTerminal,
  killTerminal,
  type TerminalSpawnOptions
} from '../terminal/TerminalManager'

export function registerTerminalHandlers(): void {
  ipcMain.handle('terminal:listShells', () => listShells())

  ipcMain.handle('terminal:spawn', (_event, opts: TerminalSpawnOptions) => {
    return spawnTerminal(opts)
  })

  ipcMain.on('terminal:input', (_event, payload: { id: string; data: string }) => {
    writeTerminal(payload)
  })

  ipcMain.on('terminal:resize', (_event, payload: { id: string; cols: number; rows: number }) => {
    resizeTerminal(payload)
  })

  ipcMain.handle('terminal:interrupt', (_event, payload: { id: string }) => {
    interruptTerminal(payload)
  })

  ipcMain.handle('terminal:kill', (_event, payload: { id: string }) => {
    killTerminal(payload)
  })
}
