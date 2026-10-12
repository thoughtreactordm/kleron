// =============================================================================
// diagnostics/chatZoneTrace — who holds the Chat Mode chat-zone role, and why.
// =============================================================================
// The chat-zone role (history sidebar, hidden tab strip) is recomputed from
// Dockview's internal group order: `chatZoneGroup` in stores/layout.ts walks
// `api.panels`, which is `api.groups` flattened, and `api.groups` is the
// component's group map in insertion (creation) order, not screen order. When
// the role lands on the wrong panel, that order is the only state that explains
// it, and nothing on screen shows it. Every entry here carries it: the groups
// in Dockview's iteration order, each with its location, header visibility,
// active panel and panel ids.
//
// Reports go through `window.__kleronDiag.report` (tag `chat-zone`, level
// info) so they land in the diagnostics JSONL beside the dock health probes.
// In packaged builds that sink is only on when `diagnostics.mode` is `on`.
//
// Imports nothing from stores or components: callers hand over the Dockview
// api and the few store values that matter, so this stays out of the store
// import graph (see install.ts's header for why that matters).
// =============================================================================

import type { DockviewApi, DockviewGroupPanel } from 'dockview-core'
import type { DiagReport } from '@shared/diagnostics'

export const CHAT_ZONE_TAG = 'chat-zone'

export interface DockGroupSnapshot {
  id: string
  /** `grid` | `edge` | `floating` | `popout`. */
  location: string
  /** Tab strip hidden — the chat zone's lock. */
  headerHidden: boolean
  activePanel: string | null
  /** Panel ids in tab order. */
  panels: string[]
}

export interface DockSnapshot {
  activePanel: string | null
  activeGroup: string | null
  /** Groups in Dockview's iteration order — the order `chatZoneGroup` walks. */
  groups: DockGroupSnapshot[]
}

export interface ChatZoneTraceInput {
  /** What just happened, e.g. `sync:onDidRemovePanel`, `safety-net:re-add`. */
  event: string
  api?: DockviewApi | null
  /** Group id the store currently treats as the chat zone, if the caller knows it. */
  zoneGroup?: string | null
  /** Conversation id the store currently treats as the zone occupant. */
  zoneConv?: string | null
  /** Anything else the snapshot cannot show: ids, flags, the route taken. */
  data?: Record<string, unknown>
}

function snapshotGroup(group: DockviewGroupPanel): DockGroupSnapshot {
  return {
    id: group.api.id,
    location: group.api.location.type,
    headerHidden: group.header.hidden,
    activePanel: group.activePanel?.id ?? null,
    panels: group.panels.map((p) => p.id)
  }
}

export function snapshotDock(api: DockviewApi | null | undefined): DockSnapshot | null {
  if (!api) return null
  return {
    activePanel: api.activePanel?.id ?? null,
    activeGroup: api.activeGroup?.api.id ?? null,
    groups: api.groups.map(snapshotGroup)
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `chat:<uuid>` reads as `chat:1a2b3c4d` in the message and a bare conversation
 * uuid as its first block; every other id (`terminal-2`, `g-7`) is left alone.
 * `data` keeps the full ids.
 */
export function shortId(id: string | null | undefined): string {
  if (!id) return '-'
  const sep = id.indexOf(':')
  const prefix = sep === -1 ? '' : id.slice(0, sep + 1)
  const rest = sep === -1 ? id : id.slice(sep + 1)
  return UUID_RE.test(rest) ? `${prefix}${rest.slice(0, 8)}` : id
}

/** One line per group: `g-3[chat:1a2b3c4d]`, `g-5:edge[explorer]`, `*` marks the active group. */
export function describeOrder(dock: DockSnapshot | null): string {
  if (!dock) return 'no dock'
  if (dock.groups.length === 0) return 'no groups'
  return dock.groups
    .map((g) => {
      const loc = g.location === 'grid' ? '' : `:${g.location}`
      const active = g.id === dock.activeGroup ? '*' : ''
      const lock = g.headerHidden ? '#' : ''
      return `${g.id}${loc}${active}${lock}[${g.panels.map(shortId).join(',')}]`
    })
    .join(' ')
}

/**
 * Pure builder, unit-tested; `traceChatZone` is the side-effecting wrapper.
 * The snapshot is spread into `data` rather than nested: main's `compactData`
 * stringifies anything three levels deep, and `groups[i].panels` (the full
 * panel ids) must survive as an array.
 */
export function chatZoneReport(input: ChatZoneTraceInput): DiagReport {
  const dock = snapshotDock(input.api)
  return {
    level: 'info',
    tag: CHAT_ZONE_TAG,
    msg: `${input.event}: zone ${input.zoneGroup ?? '-'}/${shortId(input.zoneConv)}; order ${describeOrder(dock)}`,
    data: {
      event: input.event,
      zoneGroup: input.zoneGroup ?? null,
      zoneConv: input.zoneConv ?? null,
      ...(input.data ?? {}),
      activePanel: dock?.activePanel ?? null,
      activeGroup: dock?.activeGroup ?? null,
      groups: dock?.groups ?? null
    }
  }
}

/**
 * Send one `chat-zone` entry. No-op when the diagnostics handle is absent
 * (unit tests, a popout before install) and never throws into layout code.
 */
export function traceChatZone(input: ChatZoneTraceInput): void {
  const diag = window.__kleronDiag
  if (!diag) return
  try {
    diag.report({ ...chatZoneReport(input), epoch: diag.epoch, hmr: diag.hmr })
  } catch {
    // logging must never break the layout path it observes
  }
}
