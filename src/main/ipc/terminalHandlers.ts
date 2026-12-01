// =============================================================================
// Terminal IPC — terminal:* channels. Thin delegation layer over
// TerminalManager; all spawn/fallback/batching logic lives there.
// =============================================================================
// Extracted from src/main/index.ts. Channel strings, payload shapes, and the
// handle-vs-on split (spawn/listShells/interrupt/kill = handle; input/resize =
// on) are preserved exactly.
// =============================================================================

import {
  listShells,
  spawnTerminal,
  writeTerminal,
  resizeTerminal,
  interruptTerminal,
  killTerminal,
  type TerminalSpawnOptions
} from '../terminal/TerminalManager'
import { handleIpc, onIpcMessage } from './typedIpc'

export function registerTerminalHandlers(): void {
  handleIpc('terminal:listShells', () => listShells())

  handleIpc('terminal:spawn', (_event, opts: TerminalSpawnOptions) => {
    return spawnTerminal(opts)
  })

  onIpcMessage('terminal:input', (_event, payload: { id: string; data: string }) => {
    writeTerminal(payload)
  })

  onIpcMessage('terminal:resize', (_event, payload: { id: string; cols: number; rows: number }) => {
    resizeTerminal(payload)
  })

  handleIpc('terminal:interrupt', (_event, payload: { id: string }) => {
    interruptTerminal(payload)
  })

  handleIpc('terminal:kill', (_event, payload: { id: string }) => {
    killTerminal(payload)
  })
}
