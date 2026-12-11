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
 *  - `kanbanCard:<taskId>`  — a kanban card opened in its own native Dockview
 *    tab. The kind is `kanbanCard` and the task id is carried through (WS51-4).
 *  - `widget:<widgetId>:<n>` — a further instance of a `singleton: false`
 *    widget (WS3-18, W7). Widget ids never contain a colon.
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
  /**
   * The kanban card taskId, for `kanbanCard:<taskId>` ids only. Absent for
   * every non-card panel.
   */
  taskId?: string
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
      return { kind: 'widget', instanceId: id, widgetId: id.slice(colon + 1).split(':')[0] }
    }
    if (prefix === 'kanbanCard') {
      return { kind: 'kanbanCard', instanceId: id, taskId: id.slice(colon + 1) }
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

/** The id of a widget's `n`th panel (n ≥ 2); the first is {@link widgetPanelId}. */
export function widgetInstancePanelId(widgetId: string, n: number): string {
  return `${widgetPanelId(widgetId)}:${n}`
}

/** True when `id` is a further instance (`widget:<widgetId>:<n>`), not the first panel. */
export function isWidgetInstancePanelId(id: string): boolean {
  return /^widget:[^:]+:\d+$/.test(id)
}

/** True when `id` names a widget panel (`widget:<widgetId>`). */
export function isWidgetPanelId(id: string): boolean {
  return parsePanelId(id).kind === 'widget'
}

/** The canonical Dockview panel id for a kanban card docked as a tab (WS51-4). */
export function kanbanCardPanelId(taskId: string): string {
  return `kanbanCard:${taskId}`
}

/** True when `id` names a docked kanban card panel (`kanbanCard:<taskId>`). */
export function isKanbanCardPanelId(id: string): boolean {
  return parsePanelId(id).kind === 'kanbanCard'
}

/**
 * Panel ids retired by a rename, mapped to their successor (WS27: Markdown →
 * Prose). Saved layouts, custom presets and shortcut overrides written before
 * the rename still name the old id; they are rewritten on read, not discarded.
 */
export const RENAMED_PANELS: Record<string, { id: string; component: string; title: string }> = {
  markdown: { id: 'prose', component: 'prosePanel', title: 'Prose' }
}

/**
 * A copy of a serialized dockview layout with every renamed panel moved to its
 * new id, component and title. Group ids, view lists, active views and tab
 * groups all reference panels by id, so every exact-match string is rewritten;
 * `params` is left alone because it is panel payload, not layout. Returns the
 * input itself when nothing was renamed.
 */
export function renameLegacyPanels<T>(state: T): T {
  let changed = false
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      const renamed = RENAMED_PANELS[value]
      if (!renamed) return value
      changed = true
      return renamed.id
    }
    if (Array.isArray(value)) return value.map((v) => walk(v))
    if (!value || typeof value !== 'object' || key === 'params') return value
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const renamed = RENAMED_PANELS[k]
      if (renamed && key === 'panels') {
        changed = true
        const panel = walk(v) as Record<string, unknown>
        out[renamed.id] = { ...panel, contentComponent: renamed.component, title: renamed.title }
      } else {
        out[k] = walk(v, k)
      }
    }
    return out
  }
  const result = walk(state) as T
  return changed ? result : state
}
