// ---------------------------------------------------------------------------
// Terminal tab drag-and-drop — shared MIME + payload shape
// ---------------------------------------------------------------------------
// Used by HTML5 DnD to move a terminal tab between panes/panels (and to drag a
// tab out onto a Dockview edge to spawn a new terminal panel). The PTY is never
// killed during a move — the tab object (with its outputBuffer) is relocated and
// the remounted TerminalTab replays it and re-subscribes by id.

/** Custom MIME identifying a terminal-tab drag payload on the native dataTransfer. */
export const TERMINAL_TAB_MIME = 'application/x-allurbase-terminal-tab'

export interface TerminalTabDragPayload {
  tabId: string
  fromGroupId: string
  fromPaneId: string
}
