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
 * An action forwarded from a pop-out window to the main window over
 * `popout:dispatch`.
 *
 * A pop-out hosts a single panel with no dock, no chat composer (unless it IS
 * the chat panel), and an unwired command registry (`use*Commands` only run in
 * the main window). Command-palette actions targeting another panel and
 * pin-to-chat context cards from non-chat pop-outs are sent here so the main
 * window can execute them in its fully-wired context.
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
