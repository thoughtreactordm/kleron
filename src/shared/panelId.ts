/**
 * Canonical panel-id parsing (WS17).
 *
 * Dockview panel ids come in three shapes and the renderer must read all of
 * them the same way instead of scattering `replace(/-\d+$/, '')` around:
 *
 *  - `chat:<conversationId>` — a conversation-bound chat panel. The kind is
 *    `chat` and the conversation id is carried through for restore/pop-out.
 *    (Introduced by WS17-3; a bare `chat` remains valid legacy/compat input.)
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
}

/** Parse a Dockview panel id into its kind, instance id, and optional conversation id. */
export function parsePanelId(id: string): ParsedPanelId {
  const colon = id.indexOf(':')
  if (colon !== -1 && id.slice(0, colon) === 'chat') {
    return { kind: 'chat', instanceId: id, conversationId: id.slice(colon + 1) }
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
