// =============================================================================
// Ticket snapshot persistence (WS50-5) — storage-agnostic, like CheckRunStore
// =============================================================================
// Stores per-workstream `NormalizedTicket` current + reviewed baseline snapshots
// in the per-project chat.db (`ticket_snapshots`, migration 024) so
// `.kleron/workstreams.json` holds only the lightweight `WorkstreamTicketBinding`.
// Tests wire `node:sqlite` in-memory; production wires `getChatDatabase(pmRoot)`.
// =============================================================================

import type Database from 'better-sqlite3'
import {
  isTrackerProvider,
  type NormalizedTicket,
  type TicketSnapshotRecord
} from '../../../shared/trackers'

export interface TicketSnapshotStore {
  /** Read the stored snapshot for a workstream tag, or null if none exists. */
  get(tag: string): TicketSnapshotRecord | null
  /** Read all stored snapshots in this project, ordered by workstream tag. */
  getAll(): TicketSnapshotRecord[]
  /**
   * Persist a freshly fetched ticket for `tag`.
   * - On first fetch (or when re-bound to a different provider/key), sets
   *   `baseline = current` and `reviewedAt = fetchedAt`.
   * - On subsequent refreshes of the same ticket, updates `current` and
   *   `fetchedAt` while preserving `baseline` and `reviewedAt` for drift diffs.
   */
  upsertFetch(tag: string, ticket: NormalizedTicket, now?: number): TicketSnapshotRecord
  /**
   * Advance `baseline = current` and update `reviewedAt` after the user reviews
   * ticket drift. Returns the updated record, or null if `tag` has no snapshot.
   */
  markReviewed(tag: string, now?: number): TicketSnapshotRecord | null
  /** Remove the stored snapshot for `tag` (e.g. on unbind or workstream delete). */
  delete(tag: string): boolean
}

interface TicketSnapshotRow {
  workstream_tag: string
  provider: string
  ticket_key: string
  url: string
  current_json: string
  baseline_json: string
  fetched_at: number
  reviewed_at: number
}

function rowToRecord(row: TicketSnapshotRow): TicketSnapshotRecord | null {
  if (!isTrackerProvider(row.provider)) {
    console.warn('[trackers] unreadable ticket snapshot provider', {
      workstreamTag: row.workstream_tag,
      provider: row.provider
    })
    return null
  }
  try {
    const current = JSON.parse(row.current_json) as NormalizedTicket
    const baseline = JSON.parse(row.baseline_json) as NormalizedTicket
    return {
      workstreamTag: row.workstream_tag,
      provider: row.provider,
      ticketKey: row.ticket_key,
      url: row.url,
      current,
      baseline,
      fetchedAt: Number(row.fetched_at),
      reviewedAt: Number(row.reviewed_at)
    }
  } catch (err) {
    console.warn(
      '[trackers] unreadable ticket snapshot row',
      { workstreamTag: row.workstream_tag },
      err
    )
    return null
  }
}

export class SqliteTicketSnapshotStore implements TicketSnapshotStore {
  constructor(private readonly db: Database.Database) {}

  get(tag: string): TicketSnapshotRecord | null {
    const row = this.db
      .prepare(
        `SELECT workstream_tag, provider, ticket_key, url,
                current_json, baseline_json, fetched_at, reviewed_at
           FROM ticket_snapshots
          WHERE workstream_tag = ?`
      )
      .get(tag) as TicketSnapshotRow | undefined
    return row ? rowToRecord(row) : null
  }

  getAll(): TicketSnapshotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT workstream_tag, provider, ticket_key, url,
                current_json, baseline_json, fetched_at, reviewed_at
           FROM ticket_snapshots
          ORDER BY workstream_tag ASC`
      )
      .all() as TicketSnapshotRow[]
    return rows.map(rowToRecord).filter((r): r is TicketSnapshotRecord => r !== null)
  }

  upsertFetch(tag: string, ticket: NormalizedTicket, now = Date.now()): TicketSnapshotRecord {
    const json = JSON.stringify(ticket)
    this.db
      .prepare(
        `INSERT INTO ticket_snapshots (
           workstream_tag, provider, ticket_key, url,
           current_json, baseline_json, fetched_at, reviewed_at
         )
         VALUES (
           @workstreamTag, @provider, @ticketKey, @url,
           @currentJson, @baselineJson, @fetchedAt, @reviewedAt
         )
         ON CONFLICT(workstream_tag) DO UPDATE SET
           provider      = excluded.provider,
           ticket_key    = excluded.ticket_key,
           url           = excluded.url,
           current_json  = excluded.current_json,
           fetched_at    = excluded.fetched_at,
           baseline_json = CASE
             WHEN ticket_snapshots.provider != excluded.provider
               OR ticket_snapshots.ticket_key != excluded.ticket_key
             THEN excluded.baseline_json
             ELSE ticket_snapshots.baseline_json
           END,
           reviewed_at   = CASE
             WHEN ticket_snapshots.provider != excluded.provider
               OR ticket_snapshots.ticket_key != excluded.ticket_key
             THEN excluded.reviewed_at
             ELSE ticket_snapshots.reviewed_at
           END`
      )
      .run({
        workstreamTag: tag,
        provider: ticket.provider,
        ticketKey: ticket.key,
        url: ticket.url,
        currentJson: json,
        baselineJson: json,
        fetchedAt: now,
        reviewedAt: now
      })

    const saved = this.get(tag)
    if (!saved) {
      throw new Error(`Failed to read back ticket snapshot for workstream "${tag}".`)
    }
    return saved
  }

  markReviewed(tag: string, now = Date.now()): TicketSnapshotRecord | null {
    const result = this.db
      .prepare(
        `UPDATE ticket_snapshots
            SET baseline_json = current_json,
                reviewed_at   = @reviewedAt
          WHERE workstream_tag = @workstreamTag`
      )
      .run({ workstreamTag: tag, reviewedAt: now })
    if (Number(result.changes) === 0) return null
    return this.get(tag)
  }

  delete(tag: string): boolean {
    const result = this.db.prepare('DELETE FROM ticket_snapshots WHERE workstream_tag = ?').run(tag)
    return Number(result.changes) > 0
  }
}
