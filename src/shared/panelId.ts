/**
 * Parses Dockview panel ids: `chat:<conversationId>`, `widget:<widgetId>`,
 * `widget:<widgetId>:<n>`, `kanbanCard:<taskId>`, `timer-<timerId>`, `<kind>-<n>` and bare
 * `<kind>`. Widget ids never contain a colon. Don't strip a numeric suffix with a regex: a
 * conversation id may itself end in -digits.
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
  /** The wellbeing timer id, for `timer-<timerId>` ids only. */
  timerId?: string
}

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
  if (id.startsWith('timer-')) {
    return { kind: 'dynamicTimer', instanceId: id, timerId: id.slice('timer-'.length) }
  }
  return { kind: id.replace(/-\d+$/, ''), instanceId: id }
}

/** The metadata/component kind for a panel id (e.g. `editor-2` → `editor`). */
export function panelKind(id: string): PanelKind {
  return parsePanelId(id).kind
}

export function chatPanelId(conversationId: string): string {
  return `chat:${conversationId}`
}

/** True when `id` names a chat panel (canonical `chat:<id>` or legacy bare `chat`). */
export function isChatPanelId(id: string): boolean {
  return panelKind(id) === 'chat'
}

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

export function isWidgetPanelId(id: string): boolean {
  return parsePanelId(id).kind === 'widget'
}

export function kanbanCardPanelId(taskId: string): string {
  return `kanbanCard:${taskId}`
}

export function isKanbanCardPanelId(id: string): boolean {
  return parsePanelId(id).kind === 'kanbanCard'
}

/**
 * Panel ids retired by a rename, mapped to their successor (Markdown → Prose). Saved layouts,
 * custom presets and shortcut overrides written before the rename still name the old id; they are
 * rewritten on read, not discarded.
 */
export const RENAMED_PANELS: Record<string, { id: string; component: string; title: string }> = {
  markdown: { id: 'prose', component: 'prosePanel', title: 'Prose' }
}

/**
 * Moves renamed panels to their new id, component and title in a serialized dockview layout.
 * Groups, views and tab groups reference panels by id, so every exact-match string is rewritten;
 * `params` is payload and stays. Returns the input itself when nothing was renamed.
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
