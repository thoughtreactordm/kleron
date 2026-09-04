/**
 * Canonical panel-id parsing (WS17).
 *
 * Dockview panel ids come in three shapes and the renderer must read all of
 * them the same way instead of scattering `replace(/-\d+$/, '')` around:
 *
 *  - `chat:<conversationId>` — a conversation-bound chat panel. The kind is
 *    `chat` and the conversation id is carried through for restore/pop-out.
 *    (Introduced by WS17-3; a bare `chat` remains valid legacy/compat input.)
 *  - `widget:<widgetId>`    — an external/builtin widget docked as a panel. The
 *    kind is `widget` (one generic `PANEL_METADATA.widget` host) and the widget
 *    id is carried through so restore can re-open the right widget (WS3-4).
 *  - `<kind>-<n>`            — a numeric multi-instance panel (`editor-2`).
 *  - `<kind>`               — a singleton / primary panel (`explorer`, `chat`).
 *
 * `replace(/-\d+$/, '')` is insufficient because `chat:<conversationId>` is not
 * a numeric suffix, and a conversation id may itself contain `-<digits>`.
 */

/** A panel-kind metadata key (a key of `PANEL_METADATA`). */
export type PanelKind = string

export interface ParsedPanelId {
  /** Metadata/component kind — what `PANEL_METADATA` / component lookup keys off. */
  kind: PanelKind
  /** The full panel id, unchanged. It is the single source of truth. */
  instanceId: string
  /**
   * The conversation id, for `chat:<conversationId>` ids only. Absent for a
   * bare legacy `chat` id and for every non-chat panel.
   */
  conversationId?: string
  /**
   * The widget id, for `widget:<widgetId>` ids only. Absent for every
   * non-widget panel.
   */
  widgetId?: string
}

/** Parse a Dockview panel id into its kind, instance id, and optional sub-id. */
export function parsePanelId(id: string): ParsedPanelId {
  const colon = id.indexOf(':')
  if (colon !== -1) {
    const prefix = id.slice(0, colon)
    if (prefix === 'chat') {
      return { kind: 'chat', instanceId: id, conversationId: id.slice(colon + 1) }
    }
    if (prefix === 'widget') {
      return { kind: 'widget', instanceId: id, widgetId: id.slice(colon + 1) }
    }
  }
  return { kind: id.replace(/-\d+$/, ''), instanceId: id }
}

/** The metadata/component kind for a panel id (e.g. `editor-2` → `editor`). */
export function panelKind(id: string): PanelKind {
  return parsePanelId(id).kind
}

/** The canonical panel id for a conversation. */
export function chatPanelId(conversationId: string): string {
  return `chat:${conversationId}`
}

/** True when `id` names a chat panel (canonical `chat:<id>` or legacy bare `chat`). */
export function isChatPanelId(id: string): boolean {
  return panelKind(id) === 'chat'
}

/** The canonical Dockview panel id for a widget docked as a panel. */
export function widgetPanelId(widgetId: string): string {
  return `widget:${widgetId}`
}

/** True when `id` names a widget panel (`widget:<widgetId>`). */
export function isWidgetPanelId(id: string): boolean {
  return parsePanelId(id).kind === 'widget'
}
