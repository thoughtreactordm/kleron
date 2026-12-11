// familiar/squad/SquadStore.ts — the squad's job records and pauses, in
// `userData/familiar/squad.db` (spec-familiar-squad §4, §10), and the schedule
// triggers' last slots. Apart from the old `familiar.db` so the old engine can
// be deleted without touching it (R16).
// Electron-free: tests run it on node:sqlite.

import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type {
  CardHandoff,
  CardRoute,
  CardRouteBy,
  CardRouteState,
  FamiliarId,
  Job,
  JobParkedBy,
  JobPrState,
  JobState,
  JobVerifyFailure,
  SquadAsk,
  SquadAskRecord,
  SquadAskState,
  SquadBrief,
  SquadTrigger
} from '../../../shared/familiar/squad'
import { isSquadColumn } from '../../../shared/familiar/squad'
import {
  connectorTables,
  connectorWebhookTable,
  NO_WEBHOOK_TOKENS,
  type ConnectorTables,
  type ConnectorWebhookTable,
  type WebhookTokenCodec
} from '../connectors/connectorTables'
import type { ConnectorProvider, ConnectorRef } from '../connectors/types'
import type { ScheduleStateStore } from '../scheduler'
import { scheduleStateTable } from '../scheduleStateTable'
import { cachedStatement as stmt } from '../../util/sqlStatements'

/** The slice of better-sqlite3 squad.db uses (node:sqlite matches it). */
export interface FamiliarDb {
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint }
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

interface JobRow {
  id: string
  familiar: string
  space_id: string
  card_id: string | null
  trigger: string
  title: string
  brief: string
  branch: string
  base: string | null
  landed_on: string | null
  worktree: string | null
  chat_id: string | null
  state: string
  wait_reason: string | null
  parked_by: string | null
  checkpoint: string | null
  hint: string | null
  pr_url: string | null
  pr_state: string | null
  brand: string | null
  agent: string | null
  agent_id: string | null
  effort: string | null
  route_reason: string | null
  cost_usd: number
  cost_base_usd: number
  paid: number
  spend_allowed: number
  tries: number
  verify_tries: number
  verify_failure: string | null
  last_ci_failed_sha: string | null
  created_at: number
  started_at: number | null
  ended_at: number | null
}

interface AskRow {
  id: string
  job_id: string | null
  familiar: string | null
  kind: string
  ask: string
  raised_by: string
  state: string
  error: string | null
  created_at: number
  resolved_at: number | null
}

interface BriefRow {
  job_id: string
  familiar: string
  chat_id: string | null
  body: string
  at: number
}

function rowToBrief(row: BriefRow): SquadBrief {
  return {
    jobId: row.job_id,
    familiar: row.familiar,
    ...(row.chat_id ? { chatId: row.chat_id } : {}),
    body: row.body,
    at: row.at
  }
}

const COLUMNS: Record<keyof Omit<Job, 'id'>, keyof JobRow> = {
  familiar: 'familiar',
  spaceId: 'space_id',
  cardId: 'card_id',
  trigger: 'trigger',
  title: 'title',
  brief: 'brief',
  branch: 'branch',
  base: 'base',
  landedOn: 'landed_on',
  worktree: 'worktree',
  chatId: 'chat_id',
  state: 'state',
  waitReason: 'wait_reason',
  parkedBy: 'parked_by',
  checkpoint: 'checkpoint',
  hint: 'hint',
  prUrl: 'pr_url',
  prState: 'pr_state',
  brand: 'brand',
  agent: 'agent',
  agentId: 'agent_id',
  effort: 'effort',
  routeReason: 'route_reason',
  costUsd: 'cost_usd',
  costBaseUsd: 'cost_base_usd',
  paid: 'paid',
  spendAllowed: 'spend_allowed',
  tries: 'tries',
  verifyTries: 'verify_tries',
  verifyFailure: 'verify_failure',
  lastCiFailedSha: 'last_ci_failed_sha',
  createdAt: 'created_at',
  startedAt: 'started_at',
  endedAt: 'ended_at'
}

/** A field as SQLite stores it: JSON for objects, 0/1 for booleans, null for absent. */
function toColumn(key: keyof Omit<Job, 'id'>, value: unknown): unknown {
  // Optional, and stored NOT NULL.
  if (key === 'spendAllowed') return value ? 1 : 0
  if (key === 'verifyTries') return typeof value === 'number' ? value : 0
  if (value === undefined || value === null) return null
  if (key === 'trigger' || key === 'checkpoint' || key === 'verifyFailure') {
    return JSON.stringify(value)
  }
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

function parseJson<T>(raw: string | null): T | undefined {
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    // a corrupt stored JSON column reads as absent; callers fall back to their defaults
    return undefined
  }
}

function rowToJob(row: JobRow): Job {
  const job: Job = {
    id: row.id,
    familiar: row.familiar,
    spaceId: row.space_id,
    trigger: parseJson<SquadTrigger | 'message'>(row.trigger) ?? 'message',
    title: row.title,
    brief: row.brief,
    branch: row.branch,
    worktree: row.worktree,
    chatId: row.chat_id,
    state: row.state as JobState,
    costUsd: row.cost_usd,
    costBaseUsd: row.cost_base_usd,
    paid: row.paid === 1,
    tries: row.tries,
    verifyTries: row.verify_tries ?? 0,
    createdAt: row.created_at
  }
  if (row.card_id) job.cardId = row.card_id
  if (row.wait_reason) job.waitReason = row.wait_reason
  if (row.parked_by) job.parkedBy = row.parked_by as JobParkedBy
  const checkpoint = parseJson<Job['checkpoint']>(row.checkpoint)
  if (checkpoint) job.checkpoint = checkpoint
  const verifyFailure = parseJson<JobVerifyFailure>(row.verify_failure)
  if (verifyFailure) job.verifyFailure = verifyFailure
  if (row.last_ci_failed_sha) job.lastCiFailedSha = row.last_ci_failed_sha
  if (row.base) job.base = row.base
  if (row.landed_on) job.landedOn = row.landed_on
  if (row.hint) job.hint = row.hint
  if (row.pr_url) job.prUrl = row.pr_url
  if (row.pr_state) job.prState = row.pr_state as JobPrState
  if (row.brand) job.brand = row.brand
  if (row.agent) job.agent = row.agent
  if (row.agent_id) job.agentId = row.agent_id
  if (row.effort) job.effort = row.effort as ReasoningEffort
  if (row.route_reason) job.routeReason = row.route_reason
  if (row.spend_allowed === 1) job.spendAllowed = true
  if (row.started_at !== null) job.startedAt = row.started_at
  if (row.ended_at !== null) job.endedAt = row.ended_at
  return job
}

/** A stored ask; null when its JSON no longer reads. */
function rowToAsk(row: AskRow): SquadAskRecord | null {
  const ask = parseJson<SquadAsk>(row.ask)
  if (!ask) return null
  const rec: SquadAskRecord = {
    id: row.id,
    ask,
    familiar: row.familiar,
    raisedBy: row.raised_by === 'host' ? 'host' : 'job',
    state: row.state as SquadAskState,
    createdAt: row.created_at
  }
  if (row.error) rec.error = row.error
  if (row.resolved_at !== null) rec.resolvedAt = row.resolved_at
  return rec
}

/** An update: `null` clears an optional field. */
export type JobPatch = { [K in keyof Omit<Job, 'id'>]?: Job[K] | null }

interface RouteRow {
  id: string
  space_id: string
  card_id: string
  title: string
  labels: string | null
  workstream: string | null
  column_id: string | null
  state: string
  familiar: string | null
  by: string | null
  confidence: number | null
  reason: string | null
  options: string | null
  ask_id: string | null
  job_id: string | null
  created_at: number
  updated_at: number
}

type RouteFields = Omit<CardRoute, 'id'>

const ROUTE_COLUMNS: Record<keyof RouteFields, keyof RouteRow> = {
  spaceId: 'space_id',
  cardId: 'card_id',
  title: 'title',
  labels: 'labels',
  workstream: 'workstream',
  column: 'column_id',
  state: 'state',
  familiar: 'familiar',
  by: 'by',
  confidence: 'confidence',
  reason: 'reason',
  options: 'options',
  askId: 'ask_id',
  jobId: 'job_id',
  createdAt: 'created_at',
  updatedAt: 'updated_at'
}

function routeColumn(key: keyof RouteFields, value: unknown): unknown {
  if (value === undefined || value === null) return null
  return key === 'options' || key === 'labels' ? JSON.stringify(value) : value
}

function rowToRoute(row: RouteRow): CardRoute {
  const route: CardRoute = {
    id: row.id,
    spaceId: row.space_id,
    cardId: row.card_id,
    title: row.title,
    state: row.state as CardRouteState,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
  const labels = parseJson<string[]>(row.labels)
  if (labels?.length) route.labels = labels
  if (row.workstream) route.workstream = row.workstream
  const column = row.column_id ?? undefined
  if (isSquadColumn(column)) route.column = column
  if (row.familiar) route.familiar = row.familiar
  if (row.by) route.by = row.by as CardRouteBy
  if (row.confidence !== null) route.confidence = row.confidence
  if (row.reason) route.reason = row.reason
  const options = parseJson<[FamiliarId, FamiliarId]>(row.options)
  if (options) route.options = options
  if (row.ask_id) route.askId = row.ask_id
  if (row.job_id) route.jobId = row.job_id
  return route
}

/** A route update: `null` clears an optional field. */
export type RoutePatch = { [K in keyof RouteFields]?: RouteFields[K] | null }

interface HandoffRow {
  id: string
  space_id: string
  card_id: string
  familiar: string
  from_job_id: string
  from_card_id: string | null
  from_label: string
  chat_id: string | null
  summary: string | null
  depth: number
  created_at: number
}

function rowToHandoff(row: HandoffRow): CardHandoff {
  const h: CardHandoff = {
    id: row.id,
    spaceId: row.space_id,
    cardId: row.card_id,
    familiar: row.familiar,
    fromJobId: row.from_job_id,
    from: row.from_label,
    depth: row.depth,
    createdAt: row.created_at
  }
  if (row.from_card_id) h.fromCardId = row.from_card_id
  if (row.chat_id) h.chatId = row.chat_id
  if (row.summary) h.summary = row.summary
  return h
}

/** The squad-wide pause target. */
const SQUAD = '*'

export class SquadStore {
  /** Each schedule trigger's last slot, for the scheduler (WS37-18). */
  readonly schedules: ScheduleStateStore

  /** The chat app's pairing, thread map, floors and Familiars' webhooks (squad 008, WS37-21). */
  readonly connector: ConnectorTables &
    ConnectorWebhookTable & {
      /** Decrypt the webhook tokens, and encrypt any kept as plaintext. Run once at startup. */
      loadConnectorWebhooks(): Promise<number>
      /** Asks posted to the chat app whose message doesn't yet say who answered. */
      unsettledAskRefs(provider: ConnectorProvider): ConnectorRef[]
      /** Every ask ref sharing one chat-app message (for batched asks, SH8). */
      askRefsForMessage(provider: ConnectorProvider, messageId: string): ConnectorRef[]
      /** Every message for an ask now says who answered it. */
      settleAskRefs(provider: ConnectorProvider, askId: string, at: number): void
    }

  /**
   * `webhookTokens`: how the Familiars' webhook tokens are kept at rest
   * (SecretsService in production). Without one the store keeps no webhooks.
   */
  constructor(
    private readonly db: FamiliarDb,
    webhookTokens: WebhookTokenCodec = NO_WEBHOOK_TOKENS
  ) {
    this.schedules = scheduleStateTable(db, 'squad_schedules')
    this.connector = {
      ...connectorTables(db),
      ...connectorWebhookTable(db, webhookTokens),
      unsettledAskRefs: (provider) =>
        (
          stmt(
            db,
            `SELECT * FROM connector_refs WHERE provider = ? AND kind = 'ask' AND settled_at IS NULL
               ORDER BY created_at, id`
          ).all(provider) as Record<string, unknown>[]
        ).map((r) => ({
          provider: String(r.provider) as ConnectorProvider,
          kind: 'ask' as const,
          itemId: String(r.item_id),
          channelId: String(r.channel_id),
          messageId: String(r.message_id),
          threadId: r.thread_id == null ? null : String(r.thread_id),
          createdAt: Number(r.created_at)
        })),
      askRefsForMessage: (provider, messageId) =>
        (
          stmt(
            db,
            `SELECT * FROM connector_refs WHERE provider = ? AND kind = 'ask' AND message_id = ?
               ORDER BY created_at, id`
          ).all(provider, messageId) as Record<string, unknown>[]
        ).map((r) => ({
          provider: String(r.provider) as ConnectorProvider,
          kind: 'ask' as const,
          itemId: String(r.item_id),
          channelId: String(r.channel_id),
          messageId: String(r.message_id),
          threadId: r.thread_id == null ? null : String(r.thread_id),
          createdAt: Number(r.created_at)
        })),
      settleAskRefs: (provider, askId, at) => {
        stmt(
          db,
          `UPDATE connector_refs SET settled_at = ? WHERE provider = ? AND kind = 'ask' AND item_id = ?
           AND settled_at IS NULL`
        ).run(at, provider, askId)
      }
    }
  }

  insertJob(job: Job): void {
    const keys = Object.keys(COLUMNS) as (keyof Omit<Job, 'id'>)[]
    const cols = ['id', ...keys.map((k) => COLUMNS[k])]
    stmt(
      this.db,
      `INSERT INTO squad_jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
    ).run(job.id, ...keys.map((k) => toColumn(k, job[k])))
  }

  getJob(id: string): Job | null {
    const row = stmt(this.db, 'SELECT * FROM squad_jobs WHERE id = ?').get(id) as JobRow | undefined
    return row ? rowToJob(row) : null
  }

  /** Apply `patch` and return the job as stored, or null when there is no such job. */
  updateJob(id: string, patch: JobPatch): Job | null {
    const keys = (Object.keys(patch) as (keyof JobPatch)[]).filter((k) => k in COLUMNS)
    if (keys.length > 0) {
      this.db
        .prepare(
          `UPDATE squad_jobs SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`
        )
        .run(...keys.map((k) => toColumn(k, patch[k])), id)
    }
    return this.getJob(id)
  }

  /** Jobs in `states` (all when omitted), oldest first. */
  listJobs(states?: readonly JobState[]): Job[] {
    const rows = (
      states
        ? stmt(
            this.db,
            `SELECT * FROM squad_jobs WHERE state IN (${states.map(() => '?').join(', ')}) ORDER BY created_at, id`
          ).all(...states)
        : stmt(this.db, 'SELECT * FROM squad_jobs ORDER BY created_at, id').all()
    ) as JobRow[]
    return rows.map(rowToJob)
  }

  /** Paid spend by jobs created since `since` (epoch ms): what the allowance has drawn. */
  paidSpendSince(since: number): number {
    const row = stmt(
      this.db,
      'SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM squad_jobs WHERE paid = 1 AND created_at >= ?'
    ).get(since) as { spent: number } | undefined
    return row?.spent ?? 0
  }

  // ── Asks (§6.2, R14) ──────────────────────────────────────────────────────

  insertAsk(rec: SquadAskRecord): void {
    stmt(
      this.db,
      `INSERT INTO squad_asks (id, job_id, familiar, kind, ask, raised_by, state, error, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rec.id,
      'jobId' in rec.ask ? rec.ask.jobId : null,
      rec.familiar,
      rec.ask.kind,
      JSON.stringify(rec.ask),
      rec.raisedBy,
      rec.state,
      rec.error ?? null,
      rec.createdAt,
      rec.resolvedAt ?? null
    )
  }

  getAsk(id: string): SquadAskRecord | null {
    const row = stmt(this.db, 'SELECT * FROM squad_asks WHERE id = ?').get(id) as AskRow | undefined
    return row ? rowToAsk(row) : null
  }

  /** Asks in `states` (all when omitted), oldest first. */
  listAsks(states?: readonly SquadAskState[]): SquadAskRecord[] {
    const rows = (
      states
        ? stmt(
            this.db,
            `SELECT * FROM squad_asks WHERE state IN (${states.map(() => '?').join(', ')}) ORDER BY created_at, id`
          ).all(...states)
        : stmt(this.db, 'SELECT * FROM squad_asks ORDER BY created_at, id').all()
    ) as AskRow[]
    return rows.flatMap((row) => {
      const rec = rowToAsk(row)
      return rec ? [rec] : []
    })
  }

  /** Whether `jobId` ever had an ask of `kind` raised by `by`, whatever came of it. */
  hasAsk(jobId: string, kind: SquadAsk['kind'], by: SquadAskRecord['raisedBy']): boolean {
    return !!stmt(
      this.db,
      'SELECT 1 FROM squad_asks WHERE job_id = ? AND kind = ? AND raised_by = ? LIMIT 1'
    ).get(jobId, kind, by)
  }

  /** The open asks of `kind` that `jobId` has, whoever raised them, oldest first. */
  openAsksFor(jobId: string, kind: SquadAsk['kind']): SquadAskRecord[] {
    // `job_id` and `kind` mirror the ask's own fields (insertAsk), so this
    // reads squad_asks_job instead of parsing every open ask (WS48-5).
    const rows = stmt(
      this.db,
      `SELECT * FROM squad_asks WHERE job_id = ? AND kind = ? AND state = 'open'
       ORDER BY created_at, id`
    ).all(jobId, kind) as AskRow[]
    return rows.flatMap((row) => {
      const rec = rowToAsk(row)
      return rec ? [rec] : []
    })
  }

  /** Close an ask, or record why acting on it failed (it stays open). */
  setAskState(id: string, state: SquadAskState, at: number, error?: string): SquadAskRecord | null {
    stmt(this.db, 'UPDATE squad_asks SET state = ?, error = ?, resolved_at = ? WHERE id = ?').run(
      state,
      error ?? null,
      state === 'open' ? null : at,
      id
    )
    return this.getAsk(id)
  }

  // ── Routes (§3, R9, R10) ──────────────────────────────────────────────────

  insertRoute(route: CardRoute): void {
    const cols = ['id', ...Object.values(ROUTE_COLUMNS)]
    const keys = Object.keys(ROUTE_COLUMNS) as (keyof RouteFields)[]
    stmt(
      this.db,
      `INSERT INTO squad_routes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
    ).run(route.id, ...keys.map((k) => routeColumn(k, route[k])))
  }

  getRoute(id: string): CardRoute | null {
    const row = stmt(this.db, 'SELECT * FROM squad_routes WHERE id = ?').get(id) as
      RouteRow | undefined
    return row ? rowToRoute(row) : null
  }

  /** Apply `patch` and return the route as stored. `null` clears a field. */
  updateRoute(id: string, patch: RoutePatch): CardRoute | null {
    const keys = (Object.keys(patch) as (keyof RoutePatch)[]).filter((k) => k in ROUTE_COLUMNS)
    if (keys.length > 0) {
      this.db
        .prepare(
          `UPDATE squad_routes SET ${keys.map((k) => `${ROUTE_COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`
        )
        .run(...keys.map((k) => routeColumn(k, patch[k])), id)
    }
    return this.getRoute(id)
  }

  /** Routes in `states` (all when omitted), oldest first; one space's when `spaceId` is given. */
  listRoutes(states?: readonly CardRouteState[], spaceId?: string): CardRoute[] {
    const where: string[] = []
    const args: unknown[] = []
    if (states) {
      where.push(`state IN (${states.map(() => '?').join(', ')})`)
      args.push(...states)
    }
    if (spaceId) {
      where.push('space_id = ?')
      args.push(spaceId)
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM squad_routes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at, id`
      )
      .all(...args) as RouteRow[]
    return rows.map(rowToRoute)
  }

  /**
   * Your routing answers (routing memory, U29): the routes you picked a
   * Familiar for, newest first, at most `limit`.
   */
  answeredRoutes(limit: number): CardRoute[] {
    const rows = stmt(
      this.db,
      "SELECT * FROM squad_routes WHERE by = 'you' AND familiar IS NOT NULL ORDER BY updated_at DESC, id DESC LIMIT ?"
    ).all(limit) as RouteRow[]
    return rows.map(rowToRoute)
  }

  /** Drop a job that never started (its card left Agent To Do while it waited). */
  deleteJob(id: string): void {
    stmt(this.db, 'DELETE FROM squad_jobs WHERE id = ?').run(id)
  }

  // ── Retention (WS48-5) ────────────────────────────────────────────────────

  /**
   * Drop finished history older than `before` (epoch ms), so squad.db stops
   * growing for good. Only what nothing acts on again goes:
   * - jobs that are done or taken over, with no open PR (parked, stuck and
   *   in-review jobs wait on you, however old);
   * - closed asks;
   * - closed routes whose job is gone, except your own answers (routing memory);
   * - hand-offs whose filing job is gone;
   * - briefs, all but the newest (the Hub pins it);
   * - chat-app refs, except an ask ref not yet settled.
   * Jobs go first, so the later checks see them gone. Chats, worktrees and
   * branches are never touched. Returns the rows removed.
   */
  prune(before: number): number {
    const steps = [
      `DELETE FROM squad_jobs
       WHERE state IN ('done', 'taken-over', 'cancelled')
         AND COALESCE(ended_at, created_at) < @before
         AND (pr_state IS NULL OR pr_state <> 'open')`,
      `DELETE FROM squad_asks WHERE state <> 'open' AND COALESCE(resolved_at, created_at) < @before`,
      `DELETE FROM squad_routes
       WHERE state IN ('picked', 'cancelled') AND updated_at < @before
         AND by IS NOT 'you'
         AND (job_id IS NULL OR job_id NOT IN (SELECT id FROM squad_jobs))`,
      `DELETE FROM squad_handoffs
       WHERE created_at < @before AND from_job_id NOT IN (SELECT id FROM squad_jobs)`,
      `DELETE FROM squad_briefs
       WHERE at < @before
         AND job_id <> (SELECT job_id FROM squad_briefs ORDER BY at DESC, job_id DESC LIMIT 1)`,
      `DELETE FROM connector_refs
       WHERE created_at < @before AND NOT (kind = 'ask' AND settled_at IS NULL)`
    ]
    let removed = 0
    for (const sql of steps) removed += Number(stmt(this.db, sql).run({ before }).changes)
    return removed
  }

  // ── Hand-offs (R32–R34) ───────────────────────────────────────────────────

  insertHandoff(h: CardHandoff): void {
    stmt(
      this.db,
      `INSERT INTO squad_handoffs (id, space_id, card_id, familiar, from_job_id, from_card_id, from_label, chat_id, summary, depth, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      h.id,
      h.spaceId,
      h.cardId,
      h.familiar,
      h.fromJobId,
      h.fromCardId ?? null,
      h.from,
      h.chatId ?? null,
      h.summary ?? null,
      h.depth,
      h.createdAt
    )
  }

  /** The hand-off that filed `cardId`, or null when no job filed it. */
  handoffForCard(spaceId: string, cardId: string): CardHandoff | null {
    const row = stmt(
      this.db,
      'SELECT * FROM squad_handoffs WHERE space_id = ? AND card_id = ? ORDER BY created_at DESC, id DESC LIMIT 1'
    ).get(spaceId, cardId) as HandoffRow | undefined
    return row ? rowToHandoff(row) : null
  }

  /** One space's hand-offs, oldest first. */
  listHandoffs(spaceId: string): CardHandoff[] {
    const rows = stmt(
      this.db,
      'SELECT * FROM squad_handoffs WHERE space_id = ? ORDER BY created_at, id'
    ).all(spaceId) as HandoffRow[]
    return rows.map(rowToHandoff)
  }

  // ── The morning brief (R22, U34–U36) ──────────────────────────────────────

  /** Keep a brief job's reply whole. A retry's later reply replaces it. */
  saveBrief(brief: SquadBrief): void {
    stmt(
      this.db,
      `INSERT INTO squad_briefs (job_id, familiar, chat_id, body, at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET chat_id = excluded.chat_id, body = excluded.body, at = excluded.at`
    ).run(brief.jobId, brief.familiar, brief.chatId ?? null, brief.body, brief.at)
  }

  /** The newest brief, or null before the first. */
  latestBrief(): SquadBrief | null {
    const row = stmt(
      this.db,
      'SELECT * FROM squad_briefs ORDER BY at DESC, job_id DESC LIMIT 1'
    ).get() as BriefRow | undefined
    return row ? rowToBrief(row) : null
  }

  /** A brief job's kept reply, or null. */
  briefFor(jobId: string): SquadBrief | null {
    const row = stmt(this.db, 'SELECT * FROM squad_briefs WHERE job_id = ?').get(jobId) as
      BriefRow | undefined
    return row ? rowToBrief(row) : null
  }

  // ── Pauses (U18) ──────────────────────────────────────────────────────────

  pauses(): { squad: boolean; familiars: Set<FamiliarId> } {
    const targets = (
      stmt(this.db, 'SELECT target FROM squad_pauses').all() as {
        target: string
      }[]
    ).map((r) => r.target)
    return {
      squad: targets.includes(SQUAD),
      familiars: new Set(targets.filter((t) => t !== SQUAD))
    }
  }

  /** When the squad (`familiar` omitted) or one Familiar was paused; null when it isn't. */
  pausedAt(familiar?: FamiliarId): number | null {
    const row = stmt(this.db, 'SELECT at FROM squad_pauses WHERE target = ?').get(
      familiar ?? SQUAD
    ) as { at: number } | undefined
    return row?.at ?? null
  }

  /** Pause or unpause the squad (`familiar` omitted) or one Familiar. */
  setPaused(on: boolean, familiar?: FamiliarId, at = Date.now()): void {
    const target = familiar ?? SQUAD
    if (on) {
      stmt(this.db, 'INSERT OR IGNORE INTO squad_pauses (target, at) VALUES (?, ?)').run(target, at)
    } else {
      stmt(this.db, 'DELETE FROM squad_pauses WHERE target = ?').run(target)
    }
  }
}
