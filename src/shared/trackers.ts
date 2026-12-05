// ---------------------------------------------------------------------------
// External trackers — shared types & pure drift diff (spec-kanban-v2 §5.1, V17)
// ---------------------------------------------------------------------------
// Pull-only contract shared across main adapters, per-project SQLite snapshots,
// Workstream bindings, typed IPC, and renderer UI.
// ---------------------------------------------------------------------------

/** Supported external tracker providers (`link` is the zero-config URL fallback). */
export const TRACKER_PROVIDERS = ['jira', 'github', 'linear', 'link'] as const
export type TrackerProvider = (typeof TRACKER_PROVIDERS)[number]

/** Jira authentication mode: Cloud REST v3 (email + API token) or Server/DC PAT. */
export const JIRA_AUTH_MODES = ['cloud', 'pat'] as const
export type JiraAuthMode = (typeof JIRA_AUTH_MODES)[number]

/** Normalized status bucket across Jira, GitHub Issues, Linear, and Link-only. */
export type TicketStatusCategory = 'todo' | 'in-progress' | 'done' | 'unknown'

/** Runtime guard for persisted or untrusted provider values. */
export function isTrackerProvider(value: unknown): value is TrackerProvider {
  return typeof value === 'string' && (TRACKER_PROVIDERS as readonly string[]).includes(value)
}

/** A child sub-task or checklist item extracted from an external Story/Issue. */
export interface NormalizedSubtask {
  key: string
  title: string
  statusCategory: TicketStatusCategory
  url?: string
}

/** Normalized pull-only snapshot of an external Story/Issue. */
export interface NormalizedTicket {
  provider: TrackerProvider
  /** External identifier, e.g. `PROJ-123`, `org/repo#42`, `ENG-88`. */
  key: string
  url: string
  title: string
  /** Plain markdown / normalized description text. */
  description: string
  statusName: string
  statusCategory: TicketStatusCategory
  labels: string[]
  assignee?: string
  subtasks: NormalizedSubtask[]
  /** ISO-8601 timestamp from the remote tracker (empty string when unavailable). */
  updatedAt: string
  /** ISO-8601 timestamp when Kleron fetched this snapshot. */
  fetchedAt: string
}

/**
 * Compact binding stored on `Workstream.ticket` in `.kleron/workstreams.json`.
 * Full `NormalizedTicket` snapshots live in per-project SQLite (`ticket_snapshots`)
 * so `workstreams.json` stays tiny and readable.
 */
export interface WorkstreamTicketBinding {
  provider: TrackerProvider
  key: string
  url: string
  /** ISO-8601 timestamp of the last fetched snapshot cached in SQLite. */
  lastFetchedAt?: string
  /** True when a refresh detected field changes relative to the reviewed baseline. */
  hasDrift?: boolean
}

/** Parsed external ticket reference returned by `TrackerAdapter.parseLink`. */
export interface TrackerRef {
  key: string
  url: string
}

/** Result of `TrackerService.parseUrl(url)` including the matched provider. */
export interface TrackerParsedUrl extends TrackerRef {
  provider: TrackerProvider
}

/** Default passive refresh TTL (5 minutes) for focus-triggered ticket refreshes. */
export const DEFAULT_TRACKER_REFRESH_TTL_MS = 5 * 60 * 1000

/** Optional fields when creating a new Workstream while binding a ticket. */
export interface TrackerBindCreateWorkstream {
  name?: string
  tag?: string
  color?: string
  description?: string
  spec?: string
  dependsOn?: string[]
  integrationBranch?: string
}

/** Input to `tracker:bindWorkstream`. */
export interface TrackerBindWorkstreamInput {
  /** Existing workstream tag to bind (ignored when `createWorkstream` is set). */
  workstreamTag?: string
  /** Create a new workstream for this ticket (true or partial creation fields). */
  createWorkstream?: boolean | TrackerBindCreateWorkstream
  /** External ticket URL or shorthand (e.g. `owner/repo#42`). */
  url: string
  /** Optional explicit provider override (inferred via `parseUrl` when omitted). */
  provider?: TrackerProvider
  /** Optional explicit ticket key override (inferred via `parseUrl` when omitted). */
  key?: string
}

/** Options for `tracker:refreshWorkstream`. */
export interface TrackerRefreshOptions {
  /**
   * Minimum age in ms before re-fetching from the remote tracker.
   * Pass `0` for an explicit manual refresh; omit for the default passive TTL (~5 min).
   */
  minTtlMs?: number
}

/** Snapshot record enriched with its computed drift diff (`baseline` → `current`). */
export interface TicketSnapshotView extends TicketSnapshotRecord {
  drift: TicketDriftDiff
}

/** Result of `tracker:refreshWorkstream`. */
export interface TrackerRefreshResult {
  snapshot: TicketSnapshotView
  /** True when the remote tracker was queried; false when served from the TTL cache. */
  refreshed: boolean
  /** True when `snapshot.drift.hasDrift` is true. */
  hasDrift: boolean
}

/** Result of `tracker:bindWorkstream` (generic over `Workstream` to keep trackers.ts acyclic). */
export interface TrackerBindWorkstreamResult<TWorkstream = unknown> {
  workstream: TWorkstream
  snapshot: TicketSnapshotView
}

/** Search / "Assigned to me" query result from a tracker provider. */
export interface TrackerSearchResult {
  provider: TrackerProvider
  query: string
  items: NormalizedTicket[]
}

/** Result of testing a tracker provider's credentials / CLI auth in Settings. */
export interface TrackerConnectionTestResult {
  ok: boolean
  provider: TrackerProvider
  /** Authenticated account name or login when `ok` is true. */
  account?: string
  /** Active auth mechanism reported by the adapter (e.g. `cloud`, `pat`, `gh-cli`, `api-key`). */
  authMode?: string
  /** Actionable status or error message safe to display in UI (never contains tokens). */
  message?: string
}

/** Persisted per-workstream ticket snapshot row from SQLite (`ticket_snapshots`). */
export interface TicketSnapshotRecord {
  workstreamTag: string
  provider: TrackerProvider
  ticketKey: string
  url: string
  current: NormalizedTicket
  baseline: NormalizedTicket
  /** Epoch milliseconds when `current` was fetched. */
  fetchedAt: number
  /** Epoch milliseconds when `baseline` was last set or marked reviewed. */
  reviewedAt: number
}

// ---------------------------------------------------------------------------
// Ticket drift diff (V17 — quiet badge + structured before/after diff)
// ---------------------------------------------------------------------------

export interface TicketFieldChange<T = string> {
  before: T
  after: T
}

export interface TicketStatusChange {
  beforeName: string
  afterName: string
  beforeCategory: TicketStatusCategory
  afterCategory: TicketStatusCategory
}

export interface TicketLabelsChange {
  added: string[]
  removed: string[]
  before: string[]
  after: string[]
}

export interface TicketSubtaskStatusChange {
  key: string
  title: string
  before: TicketStatusCategory
  after: TicketStatusCategory
  url?: string
}

export interface TicketSubtasksChange {
  added: NormalizedSubtask[]
  removed: NormalizedSubtask[]
  statusChanged: TicketSubtaskStatusChange[]
}

export interface TicketDriftChanges {
  title?: TicketFieldChange<string>
  description?: TicketFieldChange<string>
  status?: TicketStatusChange
  labels?: TicketLabelsChange
  subtasks?: TicketSubtasksChange
}

export interface TicketDriftDiff {
  hasDrift: boolean
  changes: TicketDriftChanges
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

/**
 * Pure diff between the reviewed `baseline` snapshot and the newly fetched
 * `current` snapshot. Detects changes to `title`, `description`,
 * `statusName`/`statusCategory`, `labels` (order-independent), and `subtasks`
 * (added, removed, or status-changed by `key`).
 */
export function computeTicketDrift(
  baseline: NormalizedTicket,
  current: NormalizedTicket
): TicketDriftDiff {
  const changes: TicketDriftChanges = {}

  if (baseline.title !== current.title) {
    changes.title = { before: baseline.title, after: current.title }
  }

  if (normalizeLineEndings(baseline.description) !== normalizeLineEndings(current.description)) {
    changes.description = { before: baseline.description, after: current.description }
  }

  if (
    baseline.statusName !== current.statusName ||
    baseline.statusCategory !== current.statusCategory
  ) {
    changes.status = {
      beforeName: baseline.statusName,
      afterName: current.statusName,
      beforeCategory: baseline.statusCategory,
      afterCategory: current.statusCategory
    }
  }

  const baseLabels = uniqueStrings(baseline.labels)
  const currLabels = uniqueStrings(current.labels)
  const baseLabelSet = new Set(baseLabels)
  const currLabelSet = new Set(currLabels)
  const addedLabels = currLabels.filter((l) => !baseLabelSet.has(l))
  const removedLabels = baseLabels.filter((l) => !currLabelSet.has(l))
  if (addedLabels.length > 0 || removedLabels.length > 0) {
    changes.labels = {
      added: addedLabels,
      removed: removedLabels,
      before: baseLabels,
      after: currLabels
    }
  }

  const baseSubtasks = new Map<string, NormalizedSubtask>()
  for (const st of baseline.subtasks) baseSubtasks.set(st.key, st)
  const currSubtasks = new Map<string, NormalizedSubtask>()
  for (const st of current.subtasks) currSubtasks.set(st.key, st)

  const addedSubtasks: NormalizedSubtask[] = []
  const removedSubtasks: NormalizedSubtask[] = []
  const statusChanged: TicketSubtaskStatusChange[] = []

  for (const st of current.subtasks) {
    const prev = baseSubtasks.get(st.key)
    if (!prev) {
      addedSubtasks.push(st)
    } else if (prev.statusCategory !== st.statusCategory) {
      statusChanged.push({
        key: st.key,
        title: st.title,
        before: prev.statusCategory,
        after: st.statusCategory,
        ...(st.url ? { url: st.url } : {})
      })
    }
  }

  for (const st of baseline.subtasks) {
    if (!currSubtasks.has(st.key)) {
      removedSubtasks.push(st)
    }
  }

  if (addedSubtasks.length > 0 || removedSubtasks.length > 0 || statusChanged.length > 0) {
    changes.subtasks = {
      added: addedSubtasks,
      removed: removedSubtasks,
      statusChanged
    }
  }

  const hasDrift =
    changes.title !== undefined ||
    changes.description !== undefined ||
    changes.status !== undefined ||
    changes.labels !== undefined ||
    changes.subtasks !== undefined

  return { hasDrift, changes }
}
