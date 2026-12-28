import type { ContextCard } from './contextCards'

export interface PopoutBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Serialisable panel params carried through the pop-out round-trip. */
export type PopoutPanelParams = Record<string, unknown>

export interface PopoutWindowInfo {
  panelId: string
  bounds: PopoutBounds
}

/**
 * A pop-out's command registry is unwired (the palette command composables only run in the main
 * window), so palette actions aimed at another panel, and pin-to-chat cards from non-chat
 * pop-outs, are sent over `popout:dispatch` for the main window to run.
 */
export type PopoutDispatch =
  | { kind: 'command'; commandId: string }
  | { kind: 'file'; relPath: string }
  | { kind: 'terminal'; command: string }
  | { kind: 'chat'; agentId: string; prompt: string }
  | { kind: 'wiki'; path: string }
  | { kind: 'kanban'; taskId: string }
  | { kind: 'artifact'; id: string; title?: string }
  | { kind: 'pin-context-card'; card: ContextCard }
  | { kind: 'patch-context-card-metadata'; id: string; metadata: Record<string, unknown> }
