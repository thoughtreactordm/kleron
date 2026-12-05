// =============================================================================
// TrackerService — Pull-only external tracker orchestration (spec-kanban-v2 §5.2)
// =============================================================================
// Coordinates the 4 pull-only adapters (Jira → GitHub → Linear → Link-only),
// WorkstreamService ticket bindings, and per-project SQLite ticket snapshots.
// Electron-free: main wires settings, secrets, chat.db, and broadcasts in
// `src/main/services/trackers/index.ts`.
// =============================================================================

import type { Workstream } from '../../../shared/kanban'
import {
  computeTicketDrift,
  DEFAULT_TRACKER_REFRESH_TTL_MS,
  type NormalizedTicket,
  type TicketSnapshotRecord,
  type TicketSnapshotView,
  type TrackerBindWorkstreamInput,
  type TrackerBindWorkstreamResult,
  type TrackerConnectionTestResult,
  type TrackerParsedUrl,
  type TrackerProvider,
  type TrackerRef,
  type TrackerRefreshOptions,
  type TrackerRefreshResult,
  type TrackerSearchResult,
  type WorkstreamTicketBinding
} from '../../../shared/trackers'
import type { WorkstreamService } from '../WorkstreamService'
import type { TicketSnapshotStore } from './snapshotStore'
import {
  isTrackerError,
  TrackerError,
  trackerErrorToConnectionResult,
  type TrackerAdapter
} from './types'

export type TrackerWorkstreamsPort = Pick<
  WorkstreamService,
  'getWorkstream' | 'createWorkstream' | 'updateWorkstream'
>

export interface TrackerServiceOptions {
  /** Ordered adapters — `parseUrl` tries them in this order (Jira → GitHub → Linear → Link). */
  adapters: readonly TrackerAdapter[]
  workstreams: TrackerWorkstreamsPort
  getSnapshotStore: (pmRoot: string) => TicketSnapshotStore
  resolvePmRoot: () => string | null
  /** Optional hook to broadcast `workstreams:changed` after ticket mutations. */
  onWorkstreamsChanged?: (pmRoot: string) => void
  /** Injectable clock (epoch ms) for deterministic TTL & snapshot tests. */
  now?: () => number
}

function toSnapshotView(record: TicketSnapshotRecord): TicketSnapshotView {
  return {
    ...record,
    drift: computeTicketDrift(record.baseline, record.current)
  }
}

function safeErrorSummary(err: unknown): { code?: string; status?: number; message: string } {
  if (isTrackerError(err)) {
    return {
      code: err.code,
      ...(err.status !== undefined ? { status: err.status } : {}),
      message: err.message
    }
  }
  return { message: err instanceof Error ? err.message : String(err) }
}

export class TrackerService {
  private readonly orderedAdapters: readonly TrackerAdapter[]
  private readonly byProvider = new Map<TrackerProvider, TrackerAdapter>()
  private readonly workstreams: TrackerWorkstreamsPort
  private readonly getSnapshotStore: (pmRoot: string) => TicketSnapshotStore
  private readonly resolvePmRoot: () => string | null
  private readonly onWorkstreamsChanged?: (pmRoot: string) => void
  private readonly now: () => number

  constructor(options: TrackerServiceOptions) {
    this.orderedAdapters = [...options.adapters]
    for (const adapter of this.orderedAdapters) {
      this.byProvider.set(adapter.provider, adapter)
    }
    this.workstreams = options.workstreams
    this.getSnapshotStore = options.getSnapshotStore
    this.resolvePmRoot = options.resolvePmRoot
    this.onWorkstreamsChanged = options.onWorkstreamsChanged
    this.now = options.now ?? (() => Date.now())
  }

  private requireAdapter(provider: TrackerProvider): TrackerAdapter {
    const adapter = this.byProvider.get(provider)
    if (!adapter) {
      throw new TrackerError(
        provider,
        'not-configured',
        `No tracker adapter registered for "${provider}".`
      )
    }
    return adapter
  }

  private requirePmRoot(): string {
    const root = this.resolvePmRoot()
    if (!root) {
      throw new Error('No project is open in Kleron.')
    }
    return root
  }

  private notifyChanged(pmRoot: string): void {
    try {
      this.onWorkstreamsChanged?.(pmRoot)
    } catch (err) {
      console.warn('[trackers] workstreams:changed broadcast failed', safeErrorSummary(err))
    }
  }

  /**
   * Detect which registered adapter recognizes `url` (Jira → GitHub → Linear → Link-only).
   * Returns `{ provider, key, url }` on match, or `null` for unrecognized/invalid input.
   */
  parseUrl(url: string): TrackerParsedUrl | null {
    const trimmed = url.trim()
    if (!trimmed) return null
    for (const adapter of this.orderedAdapters) {
      const ref = adapter.parseLink(trimmed)
      if (ref) {
        return { provider: adapter.provider, key: ref.key, url: ref.url }
      }
    }
    return null
  }

  /** Parse `url` via the adapter registry and pull its normalized ticket snapshot. */
  async fetchUrl(url: string): Promise<NormalizedTicket> {
    const parsed = this.parseUrl(url)
    if (!parsed) {
      throw new TrackerError(
        'link',
        'invalid-ref',
        'Enter a valid Jira, GitHub, Linear, or http(s) ticket URL.'
      )
    }
    return this.fetchRef(parsed.provider, { key: parsed.key, url: parsed.url })
  }

  /** Pull a normalized ticket snapshot directly from a specific provider adapter. */
  async fetchRef(provider: TrackerProvider, ref: TrackerRef): Promise<NormalizedTicket> {
    const adapter = this.requireAdapter(provider)
    try {
      return await adapter.fetch(ref)
    } catch (err) {
      if (!isTrackerError(err) || (err.code !== 'not-configured' && err.code !== 'invalid-ref')) {
        console.warn('[trackers] fetch failed', {
          provider,
          key: ref.key,
          ...safeErrorSummary(err)
        })
      }
      throw err
    }
  }

  /** Search issues on `provider` (empty query returns "Assigned to me"). */
  async search(provider: TrackerProvider, query: string): Promise<TrackerSearchResult> {
    const adapter = this.requireAdapter(provider)
    if (!adapter.search) {
      return { provider, query, items: [] }
    }
    try {
      const items = await adapter.search(query)
      return { provider, query, items }
    } catch (err) {
      if (!isTrackerError(err) || err.code !== 'not-configured') {
        console.warn('[trackers] search failed', {
          provider,
          ...safeErrorSummary(err)
        })
      }
      throw err
    }
  }

  /** Test credentials / CLI auth for `provider` (used by Settings → Kanban). */
  async testConnection(provider: TrackerProvider): Promise<TrackerConnectionTestResult> {
    const adapter = this.requireAdapter(provider)
    if (!adapter.testConnection) {
      return { ok: true, provider, message: 'No credentials required.' }
    }
    try {
      return await adapter.testConnection()
    } catch (err) {
      console.warn('[trackers] testConnection failed', {
        provider,
        ...safeErrorSummary(err)
      })
      return trackerErrorToConnectionResult(provider, err)
    }
  }

  /**
   * Fetch a ticket (or build a link-only snapshot), create or update the target
   * Workstream, store the baseline + current snapshot in SQLite, and broadcast
   * `workstreams:changed`.
   */
  async bindWorkstream(
    input: TrackerBindWorkstreamInput
  ): Promise<TrackerBindWorkstreamResult<Workstream>> {
    const rawUrl = input.url?.trim() ?? ''
    if (!rawUrl) {
      throw new TrackerError('link', 'invalid-ref', 'A ticket URL is required.')
    }

    const pmRoot = this.requirePmRoot()

    let resolved: TrackerParsedUrl | null = null
    if (input.provider && input.key?.trim()) {
      resolved = {
        provider: input.provider,
        key: input.key.trim(),
        url: rawUrl
      }
    } else if (input.provider) {
      const adapter = this.requireAdapter(input.provider)
      const ref = adapter.parseLink(rawUrl)
      if (!ref) {
        throw new TrackerError(
          input.provider,
          'invalid-ref',
          `Could not parse "${rawUrl}" as a ${input.provider} ticket.`
        )
      }
      resolved = { provider: input.provider, key: ref.key, url: ref.url }
    } else {
      resolved = this.parseUrl(rawUrl)
    }

    if (!resolved) {
      throw new TrackerError(
        'link',
        'invalid-ref',
        'Enter a valid Jira, GitHub, Linear, or http(s) ticket URL.'
      )
    }

    const creating = Boolean(input.createWorkstream)
    const targetTag = input.workstreamTag?.trim()
    if (!creating && !targetTag) {
      throw new Error('Specify an existing workstreamTag or set createWorkstream.')
    }
    if (!creating && targetTag && !this.workstreams.getWorkstream(targetTag)) {
      throw new Error(`No workstream found with tag "${targetTag}".`)
    }

    const ticket = await this.fetchRef(resolved.provider, {
      key: resolved.key,
      url: resolved.url
    })

    const binding: WorkstreamTicketBinding = {
      provider: ticket.provider,
      key: ticket.key,
      url: ticket.url,
      lastFetchedAt: ticket.fetchedAt,
      hasDrift: false
    }

    let workstream: Workstream
    if (creating) {
      const createOpts =
        typeof input.createWorkstream === 'object' && input.createWorkstream !== null
          ? input.createWorkstream
          : {}
      const name = createOpts.name?.trim() || ticket.title.trim() || ticket.key
      workstream = this.workstreams.createWorkstream({
        name,
        ...(createOpts.tag?.trim() ? { tag: createOpts.tag.trim() } : {}),
        ...(createOpts.color?.trim() ? { color: createOpts.color.trim() } : {}),
        ...(createOpts.description?.trim() ? { description: createOpts.description.trim() } : {}),
        ...(createOpts.spec?.trim() ? { spec: createOpts.spec.trim() } : {}),
        ...(createOpts.dependsOn ? { dependsOn: createOpts.dependsOn } : {}),
        ...(createOpts.integrationBranch?.trim()
          ? { integrationBranch: createOpts.integrationBranch.trim() }
          : {}),
        ticket: binding,
        ticketKey: ticket.key
      })
    } else {
      workstream = this.workstreams.updateWorkstream(targetTag!, {
        ticket: binding,
        ticketKey: ticket.key
      })
    }

    const store = this.getSnapshotStore(pmRoot)
    const record = store.upsertFetch(workstream.tag, ticket, this.now())
    this.notifyChanged(pmRoot)

    return {
      workstream,
      snapshot: toSnapshotView(record)
    }
  }

  /** Clear `Workstream.ticket` and remove the cached SQLite snapshot for `tag`. */
  unbindWorkstream(tag: string): boolean {
    const pmRoot = this.requirePmRoot()
    const existing = this.workstreams.getWorkstream(tag)
    if (!existing) return false

    this.workstreams.updateWorkstream(tag, { ticket: null })
    try {
      this.getSnapshotStore(pmRoot).delete(tag)
    } catch (err) {
      console.warn('[trackers] failed to delete ticket snapshot on unbind', {
        workstreamTag: tag,
        ...safeErrorSummary(err)
      })
    }
    this.notifyChanged(pmRoot)
    return true
  }

  /** Read `{ current, baseline, drift }` for a single workstream from SQLite. */
  getSnapshot(tag: string): TicketSnapshotView | null {
    const pmRoot = this.resolvePmRoot()
    if (!pmRoot) return null
    try {
      const record = this.getSnapshotStore(pmRoot).get(tag)
      return record ? toSnapshotView(record) : null
    } catch (err) {
      console.warn('[trackers] failed to read ticket snapshot', {
        workstreamTag: tag,
        ...safeErrorSummary(err)
      })
      return null
    }
  }

  /** Read all stored workstream ticket snapshots (with computed drift) from SQLite. */
  listSnapshots(): TicketSnapshotView[] {
    const pmRoot = this.resolvePmRoot()
    if (!pmRoot) return []
    try {
      return this.getSnapshotStore(pmRoot).getAll().map(toSnapshotView)
    } catch (err) {
      console.warn('[trackers] failed to list ticket snapshots', safeErrorSummary(err))
      return []
    }
  }

  /**
   * Re-fetch a bound workstream's ticket, respecting passive refresh TTL.
   * Pass `{ minTtlMs: 0 }` for an explicit manual refresh; omit for the default
   * passive TTL (~5 minutes). Preserves `baseline` so drift diffs stay intact.
   */
  async refreshWorkstream(
    tag: string,
    opts?: TrackerRefreshOptions
  ): Promise<TrackerRefreshResult> {
    const pmRoot = this.requirePmRoot()
    const ws = this.workstreams.getWorkstream(tag)
    if (!ws) {
      throw new Error(`No workstream found with tag "${tag}".`)
    }
    if (!ws.ticket) {
      throw new Error(`Workstream "${tag}" is not bound to an external ticket.`)
    }

    const store = this.getSnapshotStore(pmRoot)
    const existing = store.get(tag)
    const minTtlMs = opts?.minTtlMs ?? DEFAULT_TRACKER_REFRESH_TTL_MS
    const nowMs = this.now()

    if (existing && minTtlMs > 0 && nowMs - existing.fetchedAt < minTtlMs) {
      const view = toSnapshotView(existing)
      return {
        snapshot: view,
        refreshed: false,
        hasDrift: view.drift.hasDrift
      }
    }

    const ticket = await this.fetchRef(ws.ticket.provider, {
      key: ws.ticket.key,
      url: ws.ticket.url
    })
    const record = store.upsertFetch(tag, ticket, this.now())
    const snapshot = toSnapshotView(record)

    const nextBinding: WorkstreamTicketBinding = {
      ...ws.ticket,
      url: ticket.url || ws.ticket.url,
      lastFetchedAt: ticket.fetchedAt,
      hasDrift: snapshot.drift.hasDrift
    }
    const bindingChanged =
      ws.ticket.url !== nextBinding.url ||
      ws.ticket.lastFetchedAt !== nextBinding.lastFetchedAt ||
      Boolean(ws.ticket.hasDrift) !== Boolean(nextBinding.hasDrift)

    if (bindingChanged) {
      this.workstreams.updateWorkstream(tag, { ticket: nextBinding })
      this.notifyChanged(pmRoot)
    }

    return {
      snapshot,
      refreshed: true,
      hasDrift: snapshot.drift.hasDrift
    }
  }

  /** Advance `baseline = current` in SQLite and clear `Workstream.ticket.hasDrift`. */
  markDriftReviewed(tag: string): TicketSnapshotView | null {
    const pmRoot = this.requirePmRoot()
    const store = this.getSnapshotStore(pmRoot)
    const record = store.markReviewed(tag, this.now())
    const ws = this.workstreams.getWorkstream(tag)

    if (ws?.ticket && ws.ticket.hasDrift) {
      this.workstreams.updateWorkstream(tag, {
        ticket: { ...ws.ticket, hasDrift: false }
      })
      this.notifyChanged(pmRoot)
    }

    return record ? toSnapshotView(record) : null
  }
}
