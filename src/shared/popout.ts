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
 * A command-palette action forwarded from a pop-out window to the main window.
 *
 * A pop-out hosts a single panel with no dock, and its command registry is
 * unwired (the `use*Commands` composables only run in the main window). So a
 * palette action whose target isn't the pop-out's own hosted panel is sent to
 * the main window over `popout:dispatch`, which runs it in its fully-wired
 * context and focuses itself. Actions that DO target the hosted panel (opening a
 * file into a popped-out editor, running a command in a popped-out terminal) run
 * locally against the pop-out's own per-window stores and never reach here.
 */
export type PopoutDispatch =
  | { kind: 'command'; commandId: string }
  | { kind: 'file'; relPath: string }
  | { kind: 'terminal'; command: string }
  | { kind: 'chat'; agentId: string; prompt: string }
  | { kind: 'wiki'; path: string }
  | { kind: 'kanban'; taskId: string }
  | { kind: 'artifact'; id: string; title?: string }
