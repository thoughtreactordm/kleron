// Shared HTML5 drag payload for moving a terminal tab between panes, or dragging it onto a
// Dockview edge to spawn a panel. The PTY is never killed during a move: the tab object, with its
// outputBuffer, is relocated and the remounted TerminalTab replays it and re-subscribes by id.

/** Custom MIME identifying a terminal-tab drag payload on the native dataTransfer. */
export const TERMINAL_TAB_MIME = 'application/x-kleron-terminal-tab'

export interface TerminalTabDragPayload {
  tabId: string
  fromGroupId: string
  fromPaneId: string
}
