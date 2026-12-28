// Thin delegation layer over TerminalManager, which holds all spawn, fallback and batching logic.
// spawn, listShells, interrupt and kill use handle; input and resize use on.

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
