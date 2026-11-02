// familiar/store.ts — typed repositories over the Familiar SQLite store
// (spec-familiar §5.3). One small function group per table.
//
// Electron-free: the store is typed against the slice of the better-sqlite3 API
// it uses, which `node:sqlite` also satisfies, so vitest runs the real SQL.
// `familiarHostMain.ts` opens the DB at userData/familiar/familiar.db.

import type { AgentBrand } from '../../shared/adapters/types'
import type {
  ActionClass,
  McpTrust,
  Approval,
  ApprovalStatus,
  CatchUpOffer,
  Chain,
  ChainCoordination,
  ChainLanding,
  ChainStatus,
  ChainStep,
  ChannelDelivery,
  DeferredRequest,
  Directive,
  EventSourceId,
  FamiliarEvent,
  DirectiveStatus,
  FamiliarChainQuery,
  FamiliarOwnershipQuery,
  FamiliarProposal,
  FamiliarBrief,
  FamiliarCard,
  FamiliarCardKind,
  FamiliarCardUpdate,
  FamiliarGoal,
  FamiliarAvatar,
  FamiliarIdentity,
  FamiliarNote,
  FamiliarRunQuery,
  FilingBy,
  GrantSpec,
  InboxAction,
  InboxItem,
  LedgerEntry,
  AccessKind,
  AgentChoice,
  AccessStatus,
  PolicyTier,
  ProjectAccess,
  RecoveryRecord,
  RequestCardFields,
  RequestFiling,
  Run,
  RunEvent,
  RunScope,
  RunEventBody,
  RunEventQuery,
  RunJob,
  RunOverrides,
  RunState,
  RunTrigger,
  TierOverrides,
  UpkeepSeverity,
  WorkstreamOwnership
} from '../../shared/familiar/types'
import { parseFamiliarAvatar } from '../../shared/familiar/avatar'
import { DEFAULT_TIERS, narrowMcpTrust, stricter } from '../../shared/familiar/tiers'

import type { CatalogRefreshRecord } from './catalogRefresh/refresh'
import type {
  ConnectorBinding,
  ConnectorProvider,
  ConnectorRef,
  ConnectorRefKind
} from './connectors/types'

/** The slice of better-sqlite3 the store uses (node:sqlite matches it). */
export interface FamiliarDb {
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint }
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

/**
 * `activity` rows kept per run (spec-familiar-summary §4.2); the oldest go as
 * new ones land. Gate and state events don't count and are never dropped.
 */
export const RUN_ACTIVITY_CAP = 500

/** Catalog refreshes kept; each holds a full snapshot. */
export const CATALOG_REFRESH_CAP = 8

/** Updates kept per feed card; older ones are dropped as new ones land. */
export const CARD_UPDATE_CAP = 50

type Row = Record<string, unknown>

const json = (value: unknown): string => JSON.stringify(value)

function parse<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const str = (v: unknown): string | null => (v == null ? null : String(v))
const num = (v: unknown): number | null => (v == null ? null : Number(v))

// ── Row mapping ──────────────────────────────────────────────────────────────

function toConnectorRef(r: Row): ConnectorRef {
  return {
    provider: String(r.provider) as ConnectorProvider,
    kind: String(r.kind) as ConnectorRefKind,
    itemId: String(r.item_id),
    channelId: String(r.channel_id),
    messageId: String(r.message_id),
    threadId: str(r.thread_id),
    createdAt: Number(r.created_at)
  }
}

function toAccess(r: Row): ProjectAccess {
  return {
    id: String(r.id),
    name: String(r.name),
    kind: r.kind as AccessKind,
    projectRoot: str(r.project_root),
    status: r.status as AccessStatus,
    allowance: parse(r.allowance, { runsPerDay: 0, runTimeoutMinutes: 0, dailyCapUsd: 0 }),
    agent: parse(r.agent, null),
    routingProfile: str(r.routing_profile),
    tierOverrides: parse(r.policy_overrides, {}),
    channels: parse(r.channels, ['desktop']),
    checks: parse(r.checks, []),
    ...(r.human_labels != null && { humanLabels: parse<string[]>(r.human_labels, []) }),
    ...(r.trusted_mcp != null && { trustedMcp: parse<McpTrust[]>(r.trusted_mcp, []) }),
    ...(r.event_sources != null && {
      eventSources: parse<EventSourceId[]>(r.event_sources, [])
    }),
    approvedAt: num(r.approved_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  }
}

function toDirective(r: Row): Directive {
  const match = parse<Directive['match'] | null>(r.match, null)
  const agent = parse<Directive['agent'] | null>(r.agent, null)
  const tierOverrides = parse<TierOverrides | null>(r.policy_overrides, null)
  const budget = parse<Directive['budget'] | null>(r.budget, null)
  return {
    id: String(r.id),
    accessId: String(r.access_id),
    name: String(r.name),
    purpose: String(r.purpose),
    body: String(r.body),
    status: r.status as DirectiveStatus,
    isDefault: Number(r.is_default) === 1,
    ...(match && { match }),
    ...(agent && { agent }),
    ...(r.routing_profile != null && { routingProfile: String(r.routing_profile) }),
    ...(tierOverrides && { tierOverrides }),
    ...(r.trusted_mcp != null && { trustedMcp: parse<McpTrust[]>(r.trusted_mcp, []) }),
    ...(budget && { budget }),
    schedule: parse(r.schedule, null),
    approvedAt: num(r.approved_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  }
}

/** The id the migration and the compat writes give an access's seeded default directive. */
export const defaultDirectiveId = (accessId: string): string => `dir_${accessId}`

/** Each class at the stricter of the ceiling's tier and the directive's (SK6). */
export function tighterTiers(ceiling: TierOverrides, directive: TierOverrides = {}): TierOverrides {
  const out: TierOverrides = { ...ceiling }
  for (const [cls, tier] of Object.entries(directive) as [keyof TierOverrides, PolicyTier][]) {
    if (tier && stricter(tier, ceiling[cls] ?? DEFAULT_TIERS[cls])) out[cls] = tier
  }
  return out
}

/** A run scope's status: its access's, until the access is active; then its directive's, `live` reading as active. */
export function scopeStatus({ access, directive }: RunScope): AccessStatus {
  if (access.status !== 'active') return access.status
  return directive.status === 'live' ? 'active' : directive.status
}

/** A run scope's tiers: each class at the stricter of the access's and the directive's (SK6). */
export const scopeTiers = ({ access, directive }: RunScope): TierOverrides =>
  tighterTiers(access.tierOverrides, directive.tierOverrides)

/** A run scope's trusted MCP servers: the access's, narrowed by the directive's (SK6). */
export const scopeTrustedMcp = ({ access, directive }: RunScope): McpTrust[] =>
  narrowMcpTrust(access.trustedMcp, directive.trustedMcp)

/** A run scope's agent: the directive's swap, else the access's. */
export const scopeAgent = ({ access, directive }: RunScope): AgentChoice | null =>
  directive.agent ?? access.agent

/** A run scope's routing profile: the directive's, else the access's. */
export const scopeProfile = ({ access, directive }: RunScope): string | null =>
  directive.routingProfile ?? access.routingProfile

function toRun(r: Row): Run {
  const job = parse<RunJob | null>(r.job, null)
  const overrides = parse<RunOverrides | null>(r.overrides, null)
  return {
    id: String(r.id),
    accessId: String(r.access_id),
    ...(r.directive_id != null && { directiveId: String(r.directive_id) }),
    trigger: r.run_trigger as RunTrigger,
    goalRef: str(r.goal_ref),
    state: r.state as RunState,
    worktree: str(r.worktree),
    recovery: parse<RecoveryRecord | null>(r.recovery, null),
    costUsd: Number(r.cost_usd),
    summary: str(r.summary),
    createdAt: Number(r.created_at),
    startedAt: num(r.started_at),
    finishedAt: num(r.finished_at),
    ...(job && { job }),
    ...(overrides && { overrides }),
    ...(r.request_id != null && { requestId: String(r.request_id) })
  }
}

function toApproval(r: Row): Approval {
  return {
    id: String(r.id),
    runId: String(r.run_id),
    action: r.action_class as ActionClass,
    brand: r.brand as AgentBrand,
    tool: String(r.tool),
    summary: String(r.summary),
    ...(r.why != null && { why: String(r.why) }),
    ...(r.impact != null && { impact: String(r.impact) }),
    ...(Number(r.why_by_host) === 1 && { whyByHost: true }),
    payload: parse(r.payload, null),
    payloadHash: String(r.payload_hash),
    grant: parse<GrantSpec>(r.grant_spec, {
      kind: 'payload',
      action: 'unknown',
      tool: '',
      payloadHash: ''
    }),
    status: r.status as ApprovalStatus,
    createdAt: Number(r.created_at),
    decidedAt: num(r.decided_at),
    deliveries: parse<ChannelDelivery[]>(r.deliveries, [])
  }
}

function toGoal(r: Row): FamiliarGoal {
  return {
    id: String(r.id),
    accessId: String(r.access_id),
    title: String(r.title),
    body: String(r.body),
    status: r.status as FamiliarGoal['status'],
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  }
}

function toNote(r: Row): FamiliarNote {
  return {
    id: String(r.id),
    accessId: String(r.access_id),
    body: String(r.body),
    createdAt: Number(r.created_at),
    ...(r.chain_id != null && { chainId: String(r.chain_id) }),
    ...(r.task_id != null && { taskId: String(r.task_id) }),
    ...(Number(r.handoff) === 1 && { handoff: true })
  }
}

function toOwnership(r: Row): WorkstreamOwnership {
  const filter = parse<WorkstreamOwnership['filter'] | null>(r.filter, null)
  return {
    id: String(r.id),
    accessId: String(r.access_id),
    ...(r.directive_id != null && { directiveId: String(r.directive_id) }),
    projectRoot: String(r.project_root),
    workstream: String(r.workstream),
    ...(filter && { filter }),
    ...(r.cap_usd != null && { capUsd: Number(r.cap_usd) }),
    status: r.status as WorkstreamOwnership['status'],
    createdAt: Number(r.created_at)
  }
}

function toChain(r: Row): Chain {
  const landing = parse<ChainLanding | null>(r.landing, null)
  return {
    id: String(r.id),
    ownershipId: String(r.ownership_id),
    base: parse(r.base, { branch: '', sha: '' }),
    ...(r.drift != null && { drift: parse(r.drift, { sha: '', seenAt: 0 }) }),
    phaseBranch: String(r.phase_branch),
    baseline: parse(r.baseline, null),
    status: r.status as ChainStatus,
    ...(r.wait_reason != null && { waitReason: String(r.wait_reason) }),
    steps: parse<ChainStep[]>(r.steps, []),
    coordinatorTurns: Number(r.coordinator_turns),
    ...(r.coordination != null && {
      coordination: parse<ChainCoordination[]>(r.coordination, [])
    }),
    createdAt: Number(r.created_at),
    ...(landing && { landing }),
    ...(r.landed_at != null && { landedAt: Number(r.landed_at) }),
    ...(r.paused_at != null && { pausedAt: Number(r.paused_at) })
  }
}

function toCard(r: Row): FamiliarCard {
  const proposal = parse<FamiliarProposal | null>(r.proposal, null)
  const request = parse<RequestCardFields | null>(r.request, null)
  return {
    id: String(r.id),
    kind: r.kind as FamiliarCardKind,
    runId: str(r.run_id),
    accessId: str(r.access_id),
    ...(r.approval_id != null && { approvalId: String(r.approval_id) }),
    ...(proposal && { proposal }),
    ...(request && { request }),
    updates: parse<FamiliarCardUpdate[]>(r.updates, []),
    readAt: num(r.read_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  }
}

function toBrief(r: Row): FamiliarBrief {
  return {
    day: String(r.day),
    narrative: String(r.narrative ?? ''),
    markdown: String(r.markdown),
    sources: parse<unknown[]>(r.sources, []),
    createdAt: Number(r.created_at)
  }
}

/** One schedule source's row (`schedule_state`); see 002_schedule_state.sql. */
export interface ScheduleState {
  sourceId: string
  label: string
  lastSlotAt: number | null
  lastFiredAt: number | null
  lastResult: string | null
  offerSlotAt: number | null
  offeredAt: number | null
  /** Paused from the Schedules list (027_schedule_pause.sql). */
  paused: boolean
}

const emptyScheduleState = (sourceId: string): ScheduleState => ({
  sourceId,
  label: '',
  lastSlotAt: null,
  lastFiredAt: null,
  lastResult: null,
  offerSlotAt: null,
  offeredAt: null,
  paused: false
})

function toScheduleState(r: Row): ScheduleState {
  return {
    sourceId: String(r.source_id),
    label: String(r.label),
    lastSlotAt: num(r.last_slot_at),
    lastFiredAt: num(r.last_fired_at),
    lastResult: str(r.last_result),
    offerSlotAt: num(r.offer_slot_at),
    offeredAt: num(r.offered_at),
    paused: Number(r.paused ?? 0) === 1
  }
}

/** One event source's polling state for a project (`event_state`, 026_event_sources.sql). */
export interface EventState {
  source: EventSourceId
  projectRoot: string
  /** The source's own cursor; null before its first poll. */
  cursor: unknown
  etag: string | null
  lastPolledAt: number | null
  /** When it polls next; it backs off while idle. */
  backoffUntil: number | null
  /** Why it stopped polling (gh signed out); null while it polls. */
  parked: string | null
}

/** One event a source saw (`event_seen`): its request, or the event itself while it waits. */
export interface EventSeen {
  source: EventSourceId
  projectRoot: string
  key: string
  requestId: string | null
  /** Held through a quiet period; null once it opened or folded into a request. */
  event: FamiliarEvent | null
  at: number
  settledAt: number | null
}

function toEventSeen(r: Row): EventSeen {
  return {
    source: r.source as EventSourceId,
    projectRoot: String(r.project_root),
    key: String(r.key),
    requestId: str(r.request_id),
    event: parse<FamiliarEvent | null>(r.event, null),
    at: Number(r.at),
    settledAt: num(r.settled_at)
  }
}

function toDeferred(r: Row): DeferredRequest {
  return {
    id: String(r.id),
    requestId: String(r.request_id),
    accessId: String(r.access_id),
    directiveId: String(r.directive_id),
    text: String(r.text),
    at: Number(r.at),
    firedAt: num(r.fired_at),
    createdAt: Number(r.created_at)
  }
}

/** One finding an upkeep template reported for a project access (`upkeep_findings`, 004_upkeep.sql). */
export interface UpkeepFindingRow {
  accessId: string
  templateId: string
  key: string
  severity: UpkeepSeverity
  title: string
  /** The triage card filed for it; null until one is. */
  cardTaskId: string | null
  /** When it was first reported, or reported again after it was resolved. */
  firstSeen: number
  lastSeen: number
  resolvedAt: number | null
}

function toCatalogRefresh(r: Row): CatalogRefreshRecord {
  return {
    takenAt: Number(r.taken_at),
    snapshot: parse(r.snapshot, { takenAt: Number(r.taken_at), sources: [] }),
    gaps: parse(r.gaps, []),
    report: { changes: [], newGaps: [], errors: [], ...parse(r.report, {}) }
  }
}

function toUpkeepFinding(r: Row): UpkeepFindingRow {
  return {
    accessId: String(r.access_id),
    templateId: String(r.template_id),
    key: String(r.key),
    severity: r.severity as UpkeepSeverity,
    title: String(r.title),
    cardTaskId: str(r.card_task_id),
    firstSeen: Number(r.first_seen),
    lastSeen: Number(r.last_seen),
    resolvedAt: num(r.resolved_at)
  }
}

/** Run columns a run's lifetime moves; identity columns never change. */
export type RunPatch = Partial<
  Pick<
    Run,
    | 'state'
    | 'worktree'
    | 'recovery'
    | 'costUsd'
    | 'summary'
    | 'startedAt'
    | 'finishedAt'
    | 'requestId'
    | 'directiveId'
  >
> & {
  /** Null clears them. */
  overrides?: RunOverrides | null
}

/** One `filing_log` row: a request filed under `to`, from `from` (null the first time). */
export interface FilingLogEntry {
  requestId: string
  from: string | null
  to: string
  by: FilingBy
  at: number
}

const RUN_PATCH_COLUMNS: Record<keyof RunPatch, string> = {
  state: 'state',
  worktree: 'worktree',
  recovery: 'recovery',
  costUsd: 'cost_usd',
  summary: 'summary',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
  overrides: 'overrides',
  requestId: 'request_id',
  directiveId: 'directive_id'
}

/**
 * Chain fields a chain moves; `id`, `ownershipId` and `createdAt` never
 * change. Null clears `drift`, `waitReason`, `landing`, `landedAt` and `pausedAt`.
 */
export type ChainPatch = Partial<
  Pick<
    Chain,
    'base' | 'phaseBranch' | 'baseline' | 'status' | 'steps' | 'coordinatorTurns' | 'coordination'
  >
> & {
  drift?: Chain['drift'] | null
  waitReason?: string | null
  landing?: ChainLanding | null
  landedAt?: number | null
  pausedAt?: number | null
}

/** A card as its writer knows it; `update` lands as its newest update. */
export interface CardDraft {
  id: string
  kind: FamiliarCardKind
  runId: string | null
  accessId: string | null
  approvalId?: string
  proposal?: FamiliarProposal
  /** Kind `request`: set when it is opened; later drafts leave it as it is. */
  request?: RequestCardFields
  createdAt: number
  update: FamiliarCardUpdate
}

/**
 * Whether `draft` says nothing `last` didn't. A draft without attachments
 * re-derives the words of one that had them (SK9), so it adds nothing.
 */
const sameUpdate = (last: FamiliarCardUpdate, draft: FamiliarCardUpdate): boolean =>
  last.headline === draft.headline &&
  last.body === draft.body &&
  last.next === draft.next &&
  last.key === draft.key &&
  last.summarized?.throughRev === draft.summarized?.throughRev &&
  (!draft.attachments?.length || json(draft.attachments) === json(last.attachments ?? []))

/** Chain statuses with no step in flight, which a release stops at once. */
const IDLE_CHAIN_STATUSES: readonly ChainStatus[] = ['waiting', 'parked']

export class FamiliarStore {
  constructor(private readonly db: FamiliarDb) {}

  // ── familiar ───────────────────────────────────────────────────────────────

  getIdentity(): FamiliarIdentity | null {
    const r = this.db
      .prepare('SELECT name, role, created_at, avatar FROM familiar WHERE id = 1')
      .get() as Row | undefined
    return r
      ? {
          name: String(r.name),
          role: String(r.role),
          createdAt: Number(r.created_at),
          // A look that no longer parses (an animal since retired) reads as the default.
          avatar: parseFamiliarAvatar(parse<unknown>(r.avatar, null))
        }
      : null
  }

  /** Write the look (null is the default), keeping the name, role and `created_at`. */
  saveAvatar(avatar: FamiliarAvatar | null, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO familiar (id, name, role, created_at, avatar) VALUES (1, '', '', ?, ?)
         ON CONFLICT (id) DO UPDATE SET avatar = excluded.avatar`
      )
      .run(now, avatar ? json(avatar) : null)
  }

  /** Write the name and role, keeping the first `created_at`. */
  saveIdentity(name: string, role: string, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO familiar (id, name, role, created_at) VALUES (1, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role`
      )
      .run(name, role, now)
  }

  // ── chat connectors (`connector_binding`, `connector_refs`) ─────────────────

  /** The pairing for a provider, or null while it's unpaired. */
  getConnectorBinding(provider: ConnectorProvider): ConnectorBinding | null {
    const r = this.db
      .prepare(
        'SELECT provider, guild_id, channel_id, owner_user_id, paired_at FROM connector_binding WHERE provider = ?'
      )
      .get(provider) as Row | undefined
    if (!r) return null
    const guildId = str(r.guild_id)
    return {
      provider: String(r.provider) as ConnectorProvider,
      ...(guildId && { guildId }),
      channelId: String(r.channel_id),
      ownerUserId: String(r.owner_user_id),
      pairedAt: Number(r.paired_at)
    }
  }

  /** Pair a provider, replacing its old pairing. */
  saveConnectorBinding(b: ConnectorBinding): void {
    this.db
      .prepare(
        `INSERT INTO connector_binding (provider, guild_id, channel_id, owner_user_id, paired_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET guild_id = excluded.guild_id,
           channel_id = excluded.channel_id, owner_user_id = excluded.owner_user_id,
           paired_at = excluded.paired_at`
      )
      .run(b.provider, b.guildId ?? null, b.channelId, b.ownerUserId, b.pairedAt)
  }

  /** Unpair a provider. Its thread map stays, so pairing the same channel again picks it up. */
  deleteConnectorBinding(provider: ConnectorProvider): void {
    this.db.prepare('DELETE FROM connector_binding WHERE provider = ?').run(provider)
  }

  /** Record a sent message in the thread map. */
  addConnectorRef(ref: ConnectorRef): void {
    this.db
      .prepare(
        `INSERT INTO connector_refs (provider, kind, item_id, channel_id, message_id, thread_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ref.provider,
        ref.kind,
        ref.itemId,
        ref.channelId,
        ref.messageId,
        ref.threadId,
        ref.createdAt
      )
  }

  /** The newest message sent for an item: the one to edit, or the thread to post in. */
  latestConnectorRef(
    provider: ConnectorProvider,
    kind: ConnectorRefKind,
    itemId: string
  ): ConnectorRef | null {
    const r = this.db
      .prepare(
        `SELECT * FROM connector_refs WHERE provider = ? AND kind = ? AND item_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`
      )
      .get(provider, kind, itemId) as Row | undefined
    return r ? toConnectorRef(r) : null
  }

  /** Every message sent for an item, oldest first: what a decision edits (C12). */
  listConnectorRefs(
    provider: ConnectorProvider,
    kind: ConnectorRefKind,
    itemId: string
  ): ConnectorRef[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM connector_refs WHERE provider = ? AND kind = ? AND item_id = ?
         ORDER BY created_at, id`
      )
      .all(provider, kind, itemId) as Row[]
    return rows.map(toConnectorRef)
  }

  /** The row a thread, or a message's button, belongs to: what an inbound reply or action is about. */
  findConnectorRef(
    provider: ConnectorProvider,
    by: { threadId: string } | { messageId: string }
  ): ConnectorRef | null {
    // Only a request opens a thread; an approval posted in it shares its thread id.
    const [where, value] =
      'threadId' in by
        ? ["thread_id = ? AND kind = 'request'", by.threadId]
        : ['message_id = ?', by.messageId]
    const r = this.db
      .prepare(
        `SELECT * FROM connector_refs WHERE provider = ? AND ${where}
         ORDER BY created_at DESC, id DESC LIMIT 1`
      )
      .get(provider, value) as Row | undefined
    return r ? toConnectorRef(r) : null
  }

  /** Catch-up's floor in a channel or thread: the newest message id seen there. */
  getConnectorCursor(provider: ConnectorProvider, channelId: string): string | null {
    const r = this.db
      .prepare('SELECT last_seen_id FROM connector_cursors WHERE provider = ? AND channel_id = ?')
      .get(provider, channelId) as Row | undefined
    return r ? String(r.last_seen_id) : null
  }

  /** Drop a provider's floors, with its pairing: a new pairing doesn't replay what came before it. */
  clearConnectorCursors(provider: ConnectorProvider): void {
    this.db.prepare('DELETE FROM connector_cursors WHERE provider = ?').run(provider)
  }

  /** Move a floor. The adapter only ever moves it forward; the store writes what it's given. */
  setConnectorCursor(
    provider: ConnectorProvider,
    channelId: string,
    messageId: string,
    now = Date.now()
  ): void {
    this.db
      .prepare(
        `INSERT INTO connector_cursors (provider, channel_id, last_seen_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (provider, channel_id) DO UPDATE SET
           last_seen_id = excluded.last_seen_id, updated_at = excluded.updated_at`
      )
      .run(provider, channelId, messageId, now)
  }

  // ── project access (the `project_access` table) ───────────────────────────

  /** Insert or replace a project access by id. The legacy `body` and `schedule` columns stay as they are. */
  saveAccess(a: ProjectAccess): void {
    this.db
      .prepare(
        `INSERT INTO project_access (
          id, name, kind, project_root, status, allowance, agent,
          routing_profile, policy_overrides, channels, checks, human_labels, trusted_mcp,
          event_sources, approved_at, created_at, updated_at
        ) VALUES (
          @id, @name, @kind, @project_root, @status, @allowance, @agent,
          @routing_profile, @policy_overrides, @channels, @checks, @human_labels, @trusted_mcp,
          @event_sources, @approved_at, @created_at, @updated_at
        )
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name, kind = excluded.kind, project_root = excluded.project_root,
          status = excluded.status, allowance = excluded.allowance, agent = excluded.agent,
          routing_profile = excluded.routing_profile,
          policy_overrides = excluded.policy_overrides, channels = excluded.channels,
          checks = excluded.checks, human_labels = excluded.human_labels,
          trusted_mcp = excluded.trusted_mcp, event_sources = excluded.event_sources,
          approved_at = excluded.approved_at, updated_at = excluded.updated_at`
      )
      .run({
        id: a.id,
        name: a.name,
        kind: a.kind,
        project_root: a.projectRoot,
        status: a.status,
        allowance: json(a.allowance),
        agent: a.agent ? json(a.agent) : null,
        routing_profile: a.routingProfile,
        policy_overrides: json(a.tierOverrides),
        channels: json(a.channels),
        checks: json(a.checks ?? []),
        human_labels: a.humanLabels ? json(a.humanLabels) : null,
        trusted_mcp: a.trustedMcp?.length ? json(a.trustedMcp) : null,
        event_sources: a.eventSources?.length ? json(a.eventSources) : null,
        approved_at: a.approvedAt,
        created_at: a.createdAt,
        updated_at: a.updatedAt
      })
  }

  getAccess(id: string): ProjectAccess | null {
    const r = this.db.prepare('SELECT * FROM project_access WHERE id = ?').get(id) as
      | Row
      | undefined
    return r ? toAccess(r) : null
  }

  listAccesses(filter: { status?: AccessStatus; kind?: AccessKind } = {}): ProjectAccess[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM project_access
         WHERE (@status IS NULL OR status = @status) AND (@kind IS NULL OR kind = @kind)
         ORDER BY created_at`
      )
      .all({ status: filter.status ?? null, kind: filter.kind ?? null }) as Row[]
    return rows.map(toAccess)
  }

  // ── directives ─────────────────────────────────────────────────────────────

  /** Insert or replace a directive by id. Its access keeps one default (`idx_directives_default`). */
  saveDirective(d: Directive): void {
    this.db
      .prepare(
        `INSERT INTO directives (
          id, access_id, name, purpose, body, status, is_default, match, agent,
          routing_profile, policy_overrides, trusted_mcp, budget, schedule, approved_at,
          created_at, updated_at
        ) VALUES (
          @id, @access_id, @name, @purpose, @body, @status, @is_default, @match, @agent,
          @routing_profile, @policy_overrides, @trusted_mcp, @budget, @schedule, @approved_at,
          @created_at, @updated_at
        )
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name, purpose = excluded.purpose, body = excluded.body,
          status = excluded.status, is_default = excluded.is_default, match = excluded.match,
          agent = excluded.agent, routing_profile = excluded.routing_profile,
          policy_overrides = excluded.policy_overrides, trusted_mcp = excluded.trusted_mcp,
          budget = excluded.budget,
          schedule = excluded.schedule, approved_at = excluded.approved_at,
          updated_at = excluded.updated_at`
      )
      .run({
        id: d.id,
        access_id: d.accessId,
        name: d.name,
        purpose: d.purpose,
        body: d.body,
        status: d.status,
        is_default: d.isDefault ? 1 : 0,
        match: d.match ? json(d.match) : null,
        agent: d.agent ? json(d.agent) : null,
        routing_profile: d.routingProfile ?? null,
        policy_overrides: d.tierOverrides ? json(d.tierOverrides) : null,
        trusted_mcp: d.trustedMcp ? json(d.trustedMcp) : null,
        budget: d.budget ? json(d.budget) : null,
        schedule: d.schedule ? json(d.schedule) : null,
        approved_at: d.approvedAt,
        created_at: d.createdAt,
        updated_at: d.updatedAt
      })
  }

  getDirective(id: string): Directive | null {
    const r = this.db.prepare('SELECT * FROM directives WHERE id = ?').get(id) as Row | undefined
    return r ? toDirective(r) : null
  }

  /** Directives, the default first, then oldest first; `accessId` keeps one access's. */
  listDirectives(accessId?: string): Directive[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM directives WHERE (@access_id IS NULL OR access_id = @access_id)
         ORDER BY is_default DESC, created_at, rowid`
      )
      .all({ access_id: accessId ?? null }) as Row[]
    return rows.map(toDirective)
  }

  /** The access's default directive, or null on one with none yet. */
  defaultDirective(accessId: string): Directive | null {
    const r = this.db
      .prepare('SELECT * FROM directives WHERE access_id = ? AND is_default = 1')
      .get(accessId) as Row | undefined
    return r ? toDirective(r) : null
  }

  /**
   * Move the access's default to `id`. The old one is cleared first, since
   * `idx_directives_default` checks each row as it is written.
   */
  setDefaultDirective(accessId: string, id: string, now: number): void {
    this.db
      .prepare(
        'UPDATE directives SET is_default = 0, updated_at = ? WHERE access_id = ? AND is_default = 1'
      )
      .run(now, accessId)
    this.db
      .prepare(
        'UPDATE directives SET is_default = 1, updated_at = ? WHERE id = ? AND access_id = ?'
      )
      .run(now, id, accessId)
  }

  /** Delete a directive, keeping its runs. The default can't go. */
  deleteDirective(id: string): boolean {
    return (
      Number(
        this.db.prepare('DELETE FROM directives WHERE id = ? AND is_default = 0').run(id).changes
      ) > 0
    )
  }

  // ── run scopes (an access through a directive) ─────────────────────────────

  /**
   * The access seen through `directiveId`, or through its default directive
   * when that is omitted, gone, or not one of the access's. Null when the
   * access is gone or has no directive.
   */
  getScope(accessId: string, directiveId?: string): RunScope | null {
    const access = this.getAccess(accessId)
    if (!access) return null
    const picked = directiveId ? this.getDirective(directiveId) : null
    const directive = picked?.accessId === accessId ? picked : this.defaultDirective(accessId)
    return directive ? { access, directive } : null
  }

  /**
   * Each access through every one of its directives, the default first, or
   * through its default alone (`defaultsOnly`). `status` filters on `scopeStatus`.
   */
  listScopes(
    filter: { status?: AccessStatus; kind?: AccessKind; defaultsOnly?: boolean } = {}
  ): RunScope[] {
    const byAccess = new Map<string, Directive[]>()
    for (const d of this.listDirectives()) {
      if (filter.defaultsOnly && !d.isDefault) continue
      byAccess.set(d.accessId, [...(byAccess.get(d.accessId) ?? []), d])
    }
    return this.listAccesses({ kind: filter.kind })
      .flatMap((access) =>
        (byAccess.get(access.id) ?? []).map((directive) => ({ access, directive }))
      )
      .filter((scope) => !filter.status || scopeStatus(scope) === filter.status)
  }

  /**
   * Delete a project access and, by cascade, its directives, goals, runs,
   * approvals, notes, ledger, ownerships and their chains.
   */
  deleteAccess(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM project_access WHERE id = ?').run(id).changes) > 0
  }

  // ── goals ──────────────────────────────────────────────────────────────────

  saveGoal(g: FamiliarGoal): void {
    this.db
      .prepare(
        `INSERT INTO goals (id, access_id, title, body, status, created_at, updated_at)
         VALUES (@id, @access_id, @title, @body, @status, @created_at, @updated_at)
         ON CONFLICT (id) DO UPDATE SET
           title = excluded.title, body = excluded.body, status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run({
        id: g.id,
        access_id: g.accessId,
        title: g.title,
        body: g.body,
        status: g.status,
        created_at: g.createdAt,
        updated_at: g.updatedAt
      })
  }

  listGoals(accessId: string): FamiliarGoal[] {
    const rows = this.db
      .prepare('SELECT * FROM goals WHERE access_id = ? ORDER BY created_at')
      .all(accessId) as Row[]
    return rows.map(toGoal)
  }

  // ── runs ───────────────────────────────────────────────────────────────────

  insertRun(run: Run): void {
    this.db
      .prepare(
        `INSERT INTO runs (
          id, access_id, directive_id, run_trigger, goal_ref, state, worktree, recovery,
          cost_usd, summary, created_at, started_at, finished_at, job, overrides, request_id
        ) VALUES (
          @id, @access_id, @directive_id, @run_trigger, @goal_ref, @state, @worktree, @recovery,
          @cost_usd, @summary, @created_at, @started_at, @finished_at, @job, @overrides, @request_id
        )`
      )
      .run({
        id: run.id,
        access_id: run.accessId,
        directive_id: run.directiveId ?? null,
        run_trigger: run.trigger,
        goal_ref: run.goalRef,
        state: run.state,
        worktree: run.worktree,
        recovery: run.recovery ? json(run.recovery) : null,
        cost_usd: run.costUsd,
        summary: run.summary,
        created_at: run.createdAt,
        started_at: run.startedAt,
        finished_at: run.finishedAt,
        job: run.job ? json(run.job) : null,
        overrides: run.overrides ? json(run.overrides) : null,
        request_id: run.requestId ?? null
      })
  }

  updateRun(id: string, patch: RunPatch): boolean {
    const entries = (Object.keys(patch) as (keyof RunPatch)[]).filter((k) => patch[k] !== undefined)
    if (!entries.length) return false
    const sets = entries.map((k) => `${RUN_PATCH_COLUMNS[k]} = @${k}`).join(', ')
    const params: Row = { id }
    for (const k of entries) {
      const value = patch[k]
      params[k] = k === 'recovery' || k === 'overrides' ? (value ? json(value) : null) : value
    }
    return Number(this.db.prepare(`UPDATE runs SET ${sets} WHERE id = @id`).run(params).changes) > 0
  }

  getRun(id: string): Run | null {
    const r = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined
    return r ? toRun(r) : null
  }

  /** Runs, newest first. */
  listRuns(query: FamiliarRunQuery = {}): Run[] {
    const states = query.states?.length ? json(query.states) : null
    const rows = this.db
      .prepare(
        `SELECT * FROM runs
         WHERE (@access_id IS NULL OR access_id = @access_id)
           AND (@request_id IS NULL OR request_id = @request_id)
           AND (@states IS NULL OR state IN (SELECT value FROM json_each(@states)))
         ORDER BY created_at DESC, rowid DESC
         LIMIT @limit`
      )
      .all({
        access_id: query.accessId ?? null,
        request_id: query.requestId ?? null,
        states,
        limit: query.limit ?? -1
      }) as Row[]
    return rows.map(toRun)
  }

  countRuns(state: RunState): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE state = ?').get(state) as Row
    return Number(r.n)
  }

  /**
   * Park every `running` run, recording why in its recovery record (§8: disable
   * parks running runs). Returns how many were parked.
   */
  parkRunning(stopReason: string): number {
    const result = this.db
      .prepare(
        `UPDATE runs
         SET state = 'parked', recovery = json_set(COALESCE(recovery, '{}'), '$.stopReason', ?)
         WHERE state = 'running'`
      )
      .run(stopReason)
    return Number(result.changes)
  }

  // ── run_events ─────────────────────────────────────────────────────────────

  /** Told the seq of every write (append or update); the host turns it into the `events` topic. */
  onRunEvent: ((runId: string, seq: number) => void) | null = null

  /** The run's next seq. Appends and updates share it, so `rev` orders every write. */
  private nextRunEventSeq(runId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(rev), 0) + 1 AS next FROM run_events WHERE run_id = ?')
      .get(runId) as Row
    return Number(row.next)
  }

  /**
   * Append one event and return its seq. An `activity` row drops the run's
   * oldest activity past RUN_ACTIVITY_CAP; other events are kept.
   */
  appendRunEvent(runId: string, event: unknown, at = Date.now()): number {
    const seq = this.nextRunEventSeq(runId)
    const activity = (event as RunEventBody | null)?.kind === 'activity'
    this.db
      .prepare(
        'INSERT INTO run_events (run_id, seq, rev, at, event, activity) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(runId, seq, seq, at, json(event), activity ? 1 : 0)
    if (activity) {
      this.db
        .prepare(
          `DELETE FROM run_events WHERE run_id = ? AND activity = 1 AND seq <= (
             SELECT seq FROM run_events WHERE run_id = ? AND activity = 1
             ORDER BY seq DESC LIMIT 1 OFFSET ?
           )`
        )
        .run(runId, runId, RUN_ACTIVITY_CAP)
    }
    this.onRunEvent?.(runId, seq)
    return seq
  }

  /**
   * Rewrite one event in place (a tool call taking its result). Returns the
   * write's seq, now the row's `rev`, or null when the row was capped away.
   */
  updateRunEvent(runId: string, seq: number, event: unknown): number | null {
    const rev = this.nextRunEventSeq(runId)
    const changed = this.db
      .prepare('UPDATE run_events SET event = ?, rev = ? WHERE run_id = ? AND seq = ?')
      .run(json(event), rev, runId, seq).changes
    if (!Number(changed)) return null
    this.onRunEvent?.(runId, rev)
    return rev
  }

  /** MCP servers an access's runs called or asked to call a tool on (`mcp__<server>__…`). */
  seenMcpServers(accessId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT a.tool AS text FROM approvals a JOIN runs r ON r.id = a.run_id
           WHERE r.access_id = @id AND a.tool LIKE 'mcp\\_\\_%' ESCAPE '\\'
         UNION
         SELECT e.event AS text FROM run_events e JOIN runs r ON r.id = e.run_id
           WHERE r.access_id = @id AND e.event LIKE '%mcp\\_\\_%' ESCAPE '\\'`
      )
      .all({ id: accessId }) as { text: string }[]
    const out = new Set<string>()
    for (const { text } of rows) {
      for (const m of text.matchAll(/mcp__([\w.-]+?)__\w/g)) out.add(m[1])
    }
    return [...out]
  }

  /** A run's events oldest first, or only those written after `query.afterSeq`. */
  listRunEvents(runId: string, query: RunEventQuery = {}): RunEvent[] {
    const rows = this.db
      .prepare(
        'SELECT seq, rev, at, event FROM run_events WHERE run_id = ? AND rev > ? ORDER BY seq'
      )
      .all(runId, query.afterSeq ?? 0) as Row[]
    return rows.map((r) => ({
      runId,
      seq: Number(r.seq),
      rev: Number(r.rev),
      at: Number(r.at),
      event: parse(r.event, null)
    }))
  }

  // ── approvals ──────────────────────────────────────────────────────────────

  insertApproval(a: Approval): void {
    this.db
      .prepare(
        `INSERT INTO approvals (
          id, run_id, action_class, brand, tool, summary, why, impact, payload, payload_hash,
          grant_spec, status, created_at, decided_at, deliveries
        ) VALUES (
          @id, @run_id, @action_class, @brand, @tool, @summary, @why, @impact, @payload,
          @payload_hash, @grant_spec, @status, @created_at, @decided_at, @deliveries
        )`
      )
      .run({
        id: a.id,
        run_id: a.runId,
        action_class: a.action,
        brand: a.brand,
        tool: a.tool,
        summary: a.summary,
        why: a.why ?? null,
        impact: a.impact ?? null,
        payload: json(a.payload ?? null),
        payload_hash: a.payloadHash,
        grant_spec: json(a.grant),
        status: a.status,
        created_at: a.createdAt,
        decided_at: a.decidedAt,
        deliveries: json(a.deliveries)
      })
  }

  getApproval(id: string): Approval | null {
    const r = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as Row | undefined
    return r ? toApproval(r) : null
  }

  /** Approvals, newest first. */
  listApprovals(filter: { status?: ApprovalStatus; runId?: string } = {}): Approval[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM approvals
         WHERE (@status IS NULL OR status = @status) AND (@run_id IS NULL OR run_id = @run_id)
         ORDER BY created_at DESC, rowid DESC`
      )
      .all({ status: filter.status ?? null, run_id: filter.runId ?? null }) as Row[]
    return rows.map(toApproval)
  }

  /** Settle a pending approval. False when it was already settled (or missing). */
  decideApproval(
    id: string,
    status: Exclude<ApprovalStatus, 'pending'>,
    decidedAt = Date.now()
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'`
      )
      .run(status, decidedAt, id)
    return Number(result.changes) > 0
  }

  /** Give a pending approval the agent's why (and impact, when given). False once it is settled. */
  explainApproval(id: string, why: string, impact?: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE approvals SET why = ?, impact = COALESCE(?, impact), why_by_host = 0
         WHERE id = ? AND status = 'pending'`
      )
      .run(why, impact ?? null, id)
    return Number(result.changes) > 0
  }

  /**
   * The host fallback's why for a pending approval the agent left unexplained.
   * False when it's settled or the agent's why landed first.
   */
  explainApprovalByHost(id: string, why: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE approvals SET why = ?, why_by_host = 1
         WHERE id = ? AND status = 'pending' AND why IS NULL`
      )
      .run(why, id)
    return Number(result.changes) > 0
  }

  /**
   * Hand a run's pending approvals, and their cards, to the run that resumes it.
   * The cards must move too: the feed nests an approval under its run's card, and
   * a card is upserted with the run it was first written for. Returns how many moved.
   */
  moveApprovals(fromRunId: string, toRunId: string): number {
    this.db
      .prepare(
        `UPDATE familiar_cards SET run_id = ? WHERE kind = 'action' AND approval_id IN (
           SELECT id FROM approvals WHERE run_id = ? AND status = 'pending'
         )`
      )
      .run(toRunId, fromRunId)
    const result = this.db
      .prepare(`UPDATE approvals SET run_id = ? WHERE run_id = ? AND status = 'pending'`)
      .run(toRunId, fromRunId)
    return Number(result.changes)
  }

  addDelivery(id: string, delivery: ChannelDelivery): void {
    this.db
      .prepare(
        `UPDATE approvals SET deliveries = json_insert(deliveries, '$[#]', json(?)) WHERE id = ?`
      )
      .run(json(delivery), id)
  }

  // ── notes ──────────────────────────────────────────────────────────────────

  addNote(note: FamiliarNote): void {
    this.db
      .prepare(
        `INSERT INTO notes (id, access_id, body, created_at, chain_id, task_id, handoff)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        note.id,
        note.accessId,
        note.body,
        note.createdAt,
        note.chainId ?? null,
        note.taskId ?? null,
        note.handoff ? 1 : 0
      )
  }

  /**
   * A project access's notes for a run's prompt, oldest first. Handoff notes belong to
   * their chain, so they come back only with that chain's `chainId`.
   */
  listNotes(accessId: string, opts: { chainId?: string } = {}): FamiliarNote[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM notes
         WHERE access_id = @access_id AND (handoff = 0 OR chain_id = @chain_id)
         ORDER BY created_at, rowid`
      )
      .all({ access_id: accessId, chain_id: opts.chainId ?? null }) as Row[]
    return rows.map(toNote)
  }

  // ── ownerships ─────────────────────────────────────────────────────────────

  insertOwnership(o: WorkstreamOwnership): void {
    this.db
      .prepare(
        `INSERT INTO ownerships (
          id, access_id, directive_id, project_root, workstream, filter, cap_usd,
          status, created_at
        ) VALUES (
          @id, @access_id, @directive_id, @project_root, @workstream, @filter, @cap_usd,
          @status, @created_at
        )`
      )
      .run({
        id: o.id,
        access_id: o.accessId,
        directive_id: o.directiveId ?? null,
        project_root: o.projectRoot,
        workstream: o.workstream,
        filter: o.filter ? json(o.filter) : null,
        cap_usd: o.capUsd ?? null,
        status: o.status,
        created_at: o.createdAt
      })
  }

  getOwnership(id: string): WorkstreamOwnership | null {
    const r = this.db.prepare('SELECT * FROM ownerships WHERE id = ?').get(id) as Row | undefined
    return r ? toOwnership(r) : null
  }

  /** Ownerships, newest first. */
  listOwnerships(query: FamiliarOwnershipQuery = {}): WorkstreamOwnership[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM ownerships
         WHERE (@access_id IS NULL OR access_id = @access_id)
           AND (@status IS NULL OR status = @status)
         ORDER BY created_at DESC, rowid DESC`
      )
      .all({ access_id: query.accessId ?? null, status: query.status ?? null }) as Row[]
    return rows.map(toOwnership)
  }

  /**
   * Release an active ownership. Its waiting and parked chains stop now; a
   * chain mid-step stops at its next step boundary, when the scheduler sees the
   * release. False when it was already released (or missing).
   */
  releaseOwnership(id: string): boolean {
    const released = this.db
      .prepare(`UPDATE ownerships SET status = 'released' WHERE id = ? AND status = 'active'`)
      .run(id)
    if (!Number(released.changes)) return false
    this.db
      .prepare(
        `UPDATE chains SET status = 'stopped', wait_reason = 'Released'
         WHERE ownership_id = ? AND status IN (SELECT value FROM json_each(?))`
      )
      .run(id, json(IDLE_CHAIN_STATUSES))
    return true
  }

  // ── chains ─────────────────────────────────────────────────────────────────

  insertChain(c: Chain): void {
    this.db
      .prepare(
        `INSERT INTO chains (
          id, ownership_id, base, drift, phase_branch, baseline, status, wait_reason, steps,
          coordinator_turns, coordination, created_at, landing, landed_at, paused_at
        ) VALUES (
          @id, @ownership_id, @base, @drift, @phase_branch, @baseline, @status, @wait_reason,
          @steps, @coordinator_turns, @coordination, @created_at, @landing, @landed_at, @paused_at
        )`
      )
      .run({
        id: c.id,
        ownership_id: c.ownershipId,
        base: json(c.base),
        drift: c.drift ? json(c.drift) : null,
        phase_branch: c.phaseBranch,
        baseline: c.baseline ? json(c.baseline) : null,
        status: c.status,
        wait_reason: c.waitReason ?? null,
        steps: json(c.steps),
        coordinator_turns: c.coordinatorTurns,
        coordination: c.coordination ? json(c.coordination) : null,
        created_at: c.createdAt,
        landing: c.landing ? json(c.landing) : null,
        landed_at: c.landedAt ?? null,
        paused_at: c.pausedAt ?? null
      })
  }

  getChain(id: string): Chain | null {
    const r = this.db.prepare('SELECT * FROM chains WHERE id = ?').get(id) as Row | undefined
    return r ? toChain(r) : null
  }

  /** Chains, newest first. */
  listChains(query: FamiliarChainQuery = {}): Chain[] {
    const statuses = query.statuses?.length ? json(query.statuses) : null
    const rows = this.db
      .prepare(
        `SELECT * FROM chains
         WHERE (@ownership_id IS NULL OR ownership_id = @ownership_id)
           AND (@statuses IS NULL OR status IN (SELECT value FROM json_each(@statuses)))
         ORDER BY created_at DESC, rowid DESC
         LIMIT @limit`
      )
      .all({
        ownership_id: query.ownershipId ?? null,
        statuses,
        limit: query.limit ?? -1
      }) as Row[]
    return rows.map(toChain)
  }

  /** Patch a chain; fields left undefined keep their value. False when it's missing. */
  updateChain(id: string, patch: ChainPatch): boolean {
    const current = this.getChain(id)
    if (!current) return false
    const c = { ...current }
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) Object.assign(c, { [k]: v ?? undefined })
    }
    const result = this.db
      .prepare(
        `UPDATE chains SET
          base = @base, drift = @drift, phase_branch = @phase_branch, baseline = @baseline,
          status = @status,
          wait_reason = @wait_reason, steps = @steps, coordinator_turns = @coordinator_turns,
          coordination = @coordination,
          landing = @landing, landed_at = @landed_at, paused_at = @paused_at
         WHERE id = @id`
      )
      .run({
        id,
        base: json(c.base),
        drift: c.drift ? json(c.drift) : null,
        phase_branch: c.phaseBranch,
        baseline: c.baseline ? json(c.baseline) : null,
        status: c.status,
        wait_reason: c.waitReason ?? null,
        steps: json(c.steps),
        coordinator_turns: c.coordinatorTurns,
        coordination: c.coordination ? json(c.coordination) : null,
        landing: c.landing ? json(c.landing) : null,
        landed_at: c.landedAt ?? null,
        paused_at: c.pausedAt ?? null
      })
    return Number(result.changes) > 0
  }

  /**
   * Patch a chain's step for `taskId`, the latest one when the card came back.
   * False when the chain or the step is missing.
   */
  updateChainStep(
    chainId: string,
    taskId: string,
    patch: Partial<Omit<ChainStep, 'taskId'>>
  ): boolean {
    const chain = this.getChain(chainId)
    if (!chain) return false
    const index = chain.steps.findLastIndex((s) => s.taskId === taskId)
    if (index < 0) return false
    const steps = chain.steps.slice()
    steps[index] = { ...steps[index], ...patch }
    return this.updateChain(chainId, { steps })
  }

  // ── ledger ─────────────────────────────────────────────────────────────────

  getLedger(accessId: string, day: string): LedgerEntry {
    const r = this.db
      .prepare('SELECT * FROM ledger WHERE access_id = ? AND day = ?')
      .get(accessId, day) as Row | undefined
    return {
      accessId,
      day,
      runs: r ? Number(r.runs) : 0,
      spendUsd: r ? Number(r.spend_usd) : 0,
      quotaDraw: parse(r?.quota_draw, {})
    }
  }

  /** Add to an access's (or a directive's, or a host key's) day: run count, spend, and quota draw per brand. */
  addToLedger(
    accessId: string,
    day: string,
    delta: { runs?: number; spendUsd?: number; quotaDraw?: Partial<Record<AgentBrand, number>> }
  ): LedgerEntry {
    const current = this.getLedger(accessId, day)
    const quotaDraw = { ...current.quotaDraw }
    for (const [brand, n] of Object.entries(delta.quotaDraw ?? {}) as [AgentBrand, number][]) {
      quotaDraw[brand] = (quotaDraw[brand] ?? 0) + n
    }
    const next: LedgerEntry = {
      accessId,
      day,
      runs: current.runs + (delta.runs ?? 0),
      spendUsd: current.spendUsd + (delta.spendUsd ?? 0),
      quotaDraw
    }
    this.db
      .prepare(
        `INSERT INTO ledger (access_id, day, runs, spend_usd, quota_draw) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (access_id, day) DO UPDATE SET
           runs = excluded.runs, spend_usd = excluded.spend_usd, quota_draw = excluded.quota_draw`
      )
      .run(accessId, day, next.runs, next.spendUsd, json(next.quotaDraw))
    return next
  }

  // ── briefs ─────────────────────────────────────────────────────────────────

  saveBrief(brief: FamiliarBrief): void {
    this.db
      .prepare(
        `INSERT INTO briefs (day, narrative, markdown, sources, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET
           narrative = excluded.narrative, markdown = excluded.markdown,
           sources = excluded.sources, created_at = excluded.created_at`
      )
      .run(brief.day, brief.narrative, brief.markdown, json(brief.sources), brief.createdAt)
  }

  getBrief(day: string): FamiliarBrief | null {
    const r = this.db.prepare('SELECT * FROM briefs WHERE day = ?').get(day) as Row | undefined
    return r ? toBrief(r) : null
  }

  /** Briefs, newest day first. */
  listBriefs(limit = -1): FamiliarBrief[] {
    const rows = this.db
      .prepare('SELECT * FROM briefs ORDER BY day DESC LIMIT ?')
      .all(limit) as Row[]
    return rows.map(toBrief)
  }

  /** The latest brief for a day before `day`: where the next brief's window starts. */
  getBriefBefore(day: string): FamiliarBrief | null {
    const r = this.db
      .prepare('SELECT * FROM briefs WHERE day < ? ORDER BY day DESC LIMIT 1')
      .get(day) as Row | undefined
    return r ? toBrief(r) : null
  }

  // ── familiar_cards ─────────────────────────────────────────────────────────

  getCard(id: string): FamiliarCard | null {
    const r = this.db.prepare('SELECT * FROM familiar_cards WHERE id = ?').get(id) as
      | Row
      | undefined
    return r ? toCard(r) : null
  }

  /** A run's living card (S5), or null before it has one. */
  getRunCard(runId: string): FamiliarCard | null {
    const r = this.db
      .prepare("SELECT * FROM familiar_cards WHERE run_id = ? AND kind = 'run'")
      .get(runId) as Row | undefined
    return r ? toCard(r) : null
  }

  /**
   * Insert a card, or add the draft's update to it. A run card is found by its
   * run, so a run keeps one card whoever writes it. An update equal to the
   * latest one by the same author is dropped, so re-deriving a card is a no-op;
   * the owner's words never are (saying "yes" twice is two replies). Updates
   * stay newest last: one dated before the latest lands at its time. A request
   * card follows its latest turn's run, and news on it marks it unread again.
   */
  upsertCard(draft: CardDraft): { card: FamiliarCard; changed: boolean } {
    const existing =
      (draft.kind === 'run' && draft.runId ? this.getRunCard(draft.runId) : null) ??
      this.getCard(draft.id)
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO familiar_cards (
            id, kind, run_id, access_id, approval_id, proposal, request, updates,
            read_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          draft.id,
          draft.kind,
          draft.runId,
          draft.accessId,
          draft.approvalId ?? null,
          draft.proposal ? json(draft.proposal) : null,
          draft.request ? json(draft.request) : null,
          json([draft.update]),
          draft.createdAt,
          draft.update.at
        )
      return { card: this.getCard(draft.id)!, changed: true }
    }
    // A host summary and the host's own words are compared apart, so re-deriving
    // the plain text doesn't bury a summary the state hasn't moved past.
    const summarized = !!draft.update.summarized
    const lastByAuthor = existing.updates.findLast(
      (u) => u.author === draft.update.author && !!u.summarized === summarized
    )
    const proposalChanged =
      draft.proposal !== undefined && json(draft.proposal) !== json(existing.proposal)
    // Plain words for a state a summary was written after say nothing new.
    const covered =
      draft.update.author === 'host' &&
      !summarized &&
      existing.updates.some((u) => u.author === 'host' && u.summarized && u.at >= draft.update.at)
    const updateChanged =
      draft.update.author === 'owner' ||
      (!covered && (!lastByAuthor || !sameUpdate(lastByAuthor, draft.update)))
    if (!updateChanged && !proposalChanged) return { card: existing, changed: false }
    const latestAt = existing.updates.at(-1)?.at ?? existing.updatedAt
    const updates = updateChanged
      ? [...existing.updates, { ...draft.update, at: Math.max(draft.update.at, latestAt) }].slice(
          -CARD_UPDATE_CAP
        )
      : existing.updates
    const request = existing.kind === 'request'
    this.db
      .prepare(
        `UPDATE familiar_cards SET updates = ?, proposal = ?, updated_at = ?,
           access_id = COALESCE(access_id, ?), run_id = ?,
           read_at = CASE WHEN ? THEN NULL ELSE read_at END
         WHERE id = ?`
      )
      .run(
        json(updates),
        draft.proposal ? json(draft.proposal) : existing.proposal ? json(existing.proposal) : null,
        Math.max(existing.updatedAt, updates.at(-1)?.at ?? 0),
        draft.accessId,
        request ? (draft.runId ?? existing.runId) : existing.runId,
        request && updateChanged && draft.update.author !== 'owner' ? 1 : 0,
        existing.id
      )
    return { card: this.getCard(existing.id)!, changed: true }
  }

  /** Cards, most recently updated first; `kind` keeps only that kind. */
  listCards(limit = -1, kind?: FamiliarCardKind): FamiliarCard[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM familiar_cards ${kind ? 'WHERE kind = ?' : ''}
         ORDER BY updated_at DESC, created_at DESC LIMIT ?`
      )
      .all(...(kind ? [kind, limit] : [limit])) as Row[]
    return rows.map(toCard)
  }

  /** Set a request card's filing (§4.4); its other request fields stay. False when it isn't a request. */
  setRequestFiling(id: string, filing: RequestFiling): boolean {
    const card = this.getCard(id)
    if (card?.kind !== 'request' || !card.request) return false
    this.db
      .prepare('UPDATE familiar_cards SET request = ? WHERE id = ?')
      .run(json({ ...card.request, filing }), id)
    return true
  }

  /** Log a request filed under a directive, or moved to another (`filing_log`). */
  logFiling(entry: FilingLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO filing_log (request_id, from_directive, to_directive, by, at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(entry.requestId, entry.from, entry.to, entry.by, entry.at)
  }

  /** A request's filings, oldest first. */
  listFilingLog(requestId: string): FilingLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM filing_log WHERE request_id = ? ORDER BY at, id')
      .all(requestId) as Row[]
    return rows.map((r) => ({
      requestId: String(r.request_id),
      from: str(r.from_directive),
      to: String(r.to_directive),
      by: r.by as FilingBy,
      at: Number(r.at)
    }))
  }

  /** Mark a card read; a card already read keeps its first time. Null when there is no such card. */
  markCardRead(id: string, at = Date.now()): FamiliarCard | null {
    this.db
      .prepare('UPDATE familiar_cards SET read_at = COALESCE(read_at, ?) WHERE id = ?')
      .run(at, id)
    return this.getCard(id)
  }

  // ── schedule_state ─────────────────────────────────────────────────────────

  getScheduleState(sourceId: string): ScheduleState | null {
    const r = this.db.prepare('SELECT * FROM schedule_state WHERE source_id = ?').get(sourceId) as
      | Row
      | undefined
    return r ? toScheduleState(r) : null
  }

  /** Insert or update a source's row; fields left out keep their value. */
  saveScheduleState(sourceId: string, patch: Partial<Omit<ScheduleState, 'sourceId'>>): void {
    const next = { ...emptyScheduleState(sourceId), ...this.getScheduleState(sourceId), ...patch }
    this.db
      .prepare(
        `INSERT INTO schedule_state (
          source_id, label, last_slot_at, last_fired_at, last_result, offer_slot_at, offered_at,
          paused
        ) VALUES (
          @source_id, @label, @last_slot_at, @last_fired_at, @last_result, @offer_slot_at, @offered_at,
          @paused
        )
        ON CONFLICT (source_id) DO UPDATE SET
          label = excluded.label, last_slot_at = excluded.last_slot_at,
          last_fired_at = excluded.last_fired_at, last_result = excluded.last_result,
          offer_slot_at = excluded.offer_slot_at, offered_at = excluded.offered_at,
          paused = excluded.paused`
      )
      .run({
        source_id: sourceId,
        label: next.label,
        last_slot_at: next.lastSlotAt,
        last_fired_at: next.lastFiredAt,
        last_result: next.lastResult,
        offer_slot_at: next.offerSlotAt,
        offered_at: next.offeredAt,
        paused: next.paused ? 1 : 0
      })
  }

  /**
   * Mark every source so the slots it misses from now are skipped, not caught
   * up (Familiar turned off). A pending catch-up offer stays.
   */
  markSchedulesOff(): void {
    this.db.prepare(`UPDATE schedule_state SET last_result = 'off'`).run()
  }

  /** Catch-up offers waiting in the inbox, newest first. */
  listCatchUpOffers(): CatchUpOffer[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM schedule_state WHERE offer_slot_at IS NOT NULL ORDER BY offered_at DESC`
      )
      .all() as Row[]
    return rows.map((r) => ({
      sourceId: String(r.source_id),
      label: String(r.label),
      slotAt: Number(r.offer_slot_at),
      offeredAt: Number(r.offered_at ?? r.offer_slot_at)
    }))
  }

  // ── deferred_requests ──────────────────────────────────────────────────────

  insertDeferred(d: DeferredRequest): void {
    this.db
      .prepare(
        `INSERT INTO deferred_requests (
          id, request_id, access_id, directive_id, text, at, fired_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(d.id, d.requestId, d.accessId, d.directiveId, d.text, d.at, d.firedAt, d.createdAt)
  }

  getDeferred(id: string): DeferredRequest | null {
    const r = this.db.prepare('SELECT * FROM deferred_requests WHERE id = ?').get(id) as
      | Row
      | undefined
    return r ? toDeferred(r) : null
  }

  getDeferredForRequest(requestId: string): DeferredRequest | null {
    const r = this.db
      .prepare('SELECT * FROM deferred_requests WHERE request_id = ?')
      .get(requestId) as Row | undefined
    return r ? toDeferred(r) : null
  }

  /** Deferred requests still waiting for their start, soonest first. */
  listPendingDeferred(): DeferredRequest[] {
    const rows = this.db
      .prepare('SELECT * FROM deferred_requests WHERE fired_at IS NULL ORDER BY at, id')
      .all() as Row[]
    return rows.map(toDeferred)
  }

  markDeferredFired(id: string, at: number): void {
    this.db.prepare('UPDATE deferred_requests SET fired_at = ? WHERE id = ?').run(at, id)
  }

  deleteDeferred(id: string): void {
    this.db.prepare('DELETE FROM deferred_requests WHERE id = ?').run(id)
  }

  /** Move a waiting deferred request to a new start. */
  moveDeferred(id: string, at: number): void {
    this.db.prepare('UPDATE deferred_requests SET at = ? WHERE id = ?').run(at, id)
  }

  /** The newest request card each schedule source opened, by source id (`origin.schedule`). */
  latestScheduledRequests(): Map<string, string> {
    const rows = this.db
      .prepare(
        `SELECT id, json_extract(request, '$.origin.schedule.sourceId') AS source
         FROM familiar_cards
         WHERE kind = 'request' AND json_valid(request)
           AND json_extract(request, '$.origin.schedule.sourceId') IS NOT NULL
         ORDER BY created_at DESC, id DESC`
      )
      .all() as Row[]
    const out = new Map<string, string>()
    for (const r of rows) {
      const source = String(r.source)
      if (!out.has(source)) out.set(source, String(r.id))
    }
    return out
  }

  // ── event_state, event_seen ────────────────────────────────────────────────

  getEventState(source: EventSourceId, projectRoot: string): EventState | null {
    const r = this.db
      .prepare('SELECT * FROM event_state WHERE source = ? AND project_root = ?')
      .get(source, projectRoot) as Row | undefined
    if (!r) return null
    return {
      source,
      projectRoot,
      cursor: parse<unknown>(r.cursor, null),
      etag: str(r.etag),
      lastPolledAt: num(r.last_polled_at),
      backoffUntil: num(r.backoff_until),
      parked: str(r.parked)
    }
  }

  /** Insert or update a source's row; fields left out keep their value. */
  saveEventState(
    source: EventSourceId,
    projectRoot: string,
    patch: Partial<Omit<EventState, 'source' | 'projectRoot'>>
  ): void {
    const next = {
      cursor: null,
      etag: null,
      lastPolledAt: null,
      backoffUntil: null,
      parked: null,
      ...this.getEventState(source, projectRoot),
      ...patch
    }
    this.db
      .prepare(
        `INSERT INTO event_state (
          source, project_root, cursor, etag, last_polled_at, backoff_until, parked
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (source, project_root) DO UPDATE SET
          cursor = excluded.cursor, etag = excluded.etag,
          last_polled_at = excluded.last_polled_at, backoff_until = excluded.backoff_until,
          parked = excluded.parked`
      )
      .run(
        source,
        projectRoot,
        next.cursor == null ? null : json(next.cursor),
        next.etag,
        next.lastPolledAt,
        next.backoffUntil,
        next.parked
      )
  }

  getEventSeen(source: EventSourceId, projectRoot: string, key: string): EventSeen | null {
    const r = this.db
      .prepare('SELECT * FROM event_seen WHERE source = ? AND project_root = ? AND key = ?')
      .get(source, projectRoot, key) as Row | undefined
    return r ? toEventSeen(r) : null
  }

  /**
   * Record an event once: false when its key was seen already. `event` holds
   * it through a quiet period; `requestId` is the request it opened.
   */
  markEventSeen(
    e: Pick<EventSeen, 'source' | 'projectRoot' | 'key' | 'at'> & {
      requestId?: string | null
      event?: FamiliarEvent | null
    }
  ): boolean {
    const info = this.db
      .prepare(
        `INSERT INTO event_seen (source, project_root, key, request_id, event, at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (source, project_root, key) DO NOTHING`
      )
      .run(
        e.source,
        e.projectRoot,
        e.key,
        e.requestId ?? null,
        e.event ? json(e.event) : null,
        e.at
      )
    return Number(info.changes) > 0
  }

  /** Point held events at the request they opened or folded into, dropping what was held. */
  setEventRequest(
    source: EventSourceId,
    projectRoot: string,
    keys: string[],
    requestId: string
  ): void {
    const stmt = this.db.prepare(
      `UPDATE event_seen SET request_id = ?, event = NULL
       WHERE source = ? AND project_root = ? AND key = ?`
    )
    for (const key of keys) stmt.run(requestId, source, projectRoot, key)
  }

  /** Events held through a quiet period, oldest first. */
  listHeldEvents(source: EventSourceId, projectRoot: string): EventSeen[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM event_seen
         WHERE source = ? AND project_root = ? AND request_id IS NULL AND event IS NOT NULL
         ORDER BY at, key`
      )
      .all(source, projectRoot) as Row[]
    return rows.map(toEventSeen)
  }

  /** Events whose key starts with `prefix` that opened a request and aren't settled yet. */
  listUnsettledEvents(source: EventSourceId, projectRoot: string, prefix: string): EventSeen[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM event_seen
         WHERE source = ? AND project_root = ? AND request_id IS NOT NULL
           AND settled_at IS NULL AND substr(key, 1, length(?)) = ?
         ORDER BY at, key`
      )
      .all(source, projectRoot, prefix, prefix) as Row[]
    return rows.map(toEventSeen)
  }

  markEventSettled(source: EventSourceId, projectRoot: string, key: string, at: number): void {
    this.db
      .prepare(
        'UPDATE event_seen SET settled_at = ? WHERE source = ? AND project_root = ? AND key = ?'
      )
      .run(at, source, projectRoot, key)
  }

  /** The distinct requests a source opened for a project since `since`, besides `except`. */
  countEventRequests(
    source: EventSourceId,
    projectRoot: string,
    since: number,
    except: string
  ): number {
    const r = this.db
      .prepare(
        `SELECT COUNT(DISTINCT request_id) AS n FROM event_seen
         WHERE source = ? AND project_root = ? AND at >= ?
           AND request_id IS NOT NULL AND request_id != ?`
      )
      .get(source, projectRoot, since, except) as Row
    return Number(r.n)
  }

  /** How many of a source's events point at `requestId` (the day's "N more" request). */
  countEventsIn(source: EventSourceId, projectRoot: string, requestId: string): number {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM event_seen
         WHERE source = ? AND project_root = ? AND request_id = ?`
      )
      .get(source, projectRoot, requestId) as Row
    return Number(r.n)
  }

  // ── upkeep_findings ────────────────────────────────────────────────────────

  getUpkeepFinding(accessId: string, templateId: string, key: string): UpkeepFindingRow | null {
    const r = this.db
      .prepare('SELECT * FROM upkeep_findings WHERE access_id = ? AND template_id = ? AND key = ?')
      .get(accessId, templateId, key) as Row | undefined
    return r ? toUpkeepFinding(r) : null
  }

  /** Insert or replace one finding's row. */
  saveUpkeepFinding(f: UpkeepFindingRow): void {
    this.db
      .prepare(
        `INSERT INTO upkeep_findings (
          access_id, template_id, key, severity, title, card_task_id,
          first_seen, last_seen, resolved_at
        ) VALUES (
          @access_id, @template_id, @key, @severity, @title, @card_task_id,
          @first_seen, @last_seen, @resolved_at
        )
        ON CONFLICT (access_id, template_id, key) DO UPDATE SET
          severity = excluded.severity, title = excluded.title,
          card_task_id = excluded.card_task_id, first_seen = excluded.first_seen,
          last_seen = excluded.last_seen, resolved_at = excluded.resolved_at`
      )
      .run({
        access_id: f.accessId,
        template_id: f.templateId,
        key: f.key,
        severity: f.severity,
        title: f.title,
        card_task_id: f.cardTaskId,
        first_seen: f.firstSeen,
        last_seen: f.lastSeen,
        resolved_at: f.resolvedAt
      })
  }

  /** A template's open findings for a project access. */
  listOpenUpkeepFindings(accessId: string, templateId: string): UpkeepFindingRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM upkeep_findings
         WHERE access_id = ? AND template_id = ? AND resolved_at IS NULL ORDER BY key`
      )
      .all(accessId, templateId) as Row[]
    return rows.map(toUpkeepFinding)
  }

  /** Findings first seen, or resolved, in `(since, until]`, oldest first. */
  listUpkeepFindingChanges(since: number, until: number): UpkeepFindingRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM upkeep_findings
         WHERE (first_seen > @since AND first_seen <= @until)
            OR (resolved_at > @since AND resolved_at <= @until)
         ORDER BY access_id, template_id, first_seen, key`
      )
      .all({ since, until }) as Row[]
    return rows.map(toUpkeepFinding)
  }

  // ── catalog_refreshes ──────────────────────────────────────────────────────

  /** Store a refresh, keeping the newest `CATALOG_REFRESH_CAP`. */
  saveCatalogRefresh(r: CatalogRefreshRecord): void {
    this.db
      .prepare(
        'INSERT INTO catalog_refreshes (taken_at, snapshot, gaps, report) VALUES (?, ?, ?, ?)'
      )
      .run(r.takenAt, json(r.snapshot), json(r.gaps), json(r.report))
    this.db
      .prepare(
        `DELETE FROM catalog_refreshes WHERE id NOT IN (
           SELECT id FROM catalog_refreshes ORDER BY taken_at DESC, id DESC LIMIT ?
         )`
      )
      .run(CATALOG_REFRESH_CAP)
  }

  getLatestCatalogRefresh(): CatalogRefreshRecord | null {
    const r = this.db
      .prepare('SELECT * FROM catalog_refreshes ORDER BY taken_at DESC, id DESC LIMIT 1')
      .get() as Row | undefined
    return r ? toCatalogRefresh(r) : null
  }

  /** Refreshes taken in `(since, until]`, oldest first. */
  listCatalogRefreshes(since: number, until: number): CatalogRefreshRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM catalog_refreshes WHERE taken_at > ? AND taken_at <= ?
         ORDER BY taken_at, id`
      )
      .all(since, until) as Row[]
    return rows.map(toCatalogRefresh)
  }

  // ── inbox ──────────────────────────────────────────────────────────────────

  /**
   * What waits for you, newest first (§5.8, §8): pending approvals, runs that
   * stopped short, catch-up offers, and the brief for `today`.
   */
  listInbox(today: string): InboxItem[] {
    const pending = this.listApprovals({ status: 'pending' })
    const items: InboxItem[] = pending.map((approval) => ({
      kind: 'approval',
      id: `approval:${approval.id}`,
      createdAt: approval.createdAt,
      approval,
      actions: ['approve', 'deny', 'open']
    }))
    // A chain parked on a failed step: one item for the step, in place of its run's (CH7).
    // The host adds the card and its dependents, which only the board knows.
    const stepRuns = new Set<string>()
    for (const chain of this.listChains({ statuses: ['parked'] })) {
      const step = chain.steps.at(-1)
      const run = step?.outcome === 'failed' ? this.getRun(step.runIds.at(-1) ?? '') : null
      if (!step || !run) continue
      stepRuns.add(run.id)
      const actions: InboxAction[] = ['retry']
      // Kleron stopped mid-step with uncommitted changes (D20): Retry keeps them, this drops them.
      if (step.failure?.kind === 'restart' && run.recovery?.dirtyFiles?.length) {
        actions.push('discard-retry')
      }
      actions.push('skip-card')
      if (run.recovery?.branch && !run.recovery.resolution) actions.push('continue')
      items.push({
        kind: 'chain',
        id: `chain:${chain.id}`,
        createdAt: step.endedAt ?? chain.createdAt,
        chain,
        step,
        run,
        card: null,
        dependents: [],
        actions: [...actions, 'stop-chain', 'open']
      })
    }
    // A chain's landing (§4.6): parked on the base merge, the checks or a land run
    // with no PR; or landed, the latest of its ownership, with its cards and the
    // next-landing gate. The host adds the cards and drops one with nothing to say.
    for (const chain of this.listChains({ statuses: ['parked', 'landed'] })) {
      const landing = chain.landing
      const ownership = this.getOwnership(chain.ownershipId)
      if (!landing || !ownership) continue
      const [latest] = this.listChains({ ownershipId: ownership.id, limit: 1 })
      if (chain.status === 'landed' && latest?.id !== chain.id) continue
      if (chain.status === 'parked' && !landing.failure) continue
      const run = landing.runIds.at(-1)
      if (chain.status === 'parked' && run) stepRuns.add(run)
      items.push({
        kind: 'episode',
        id: `episode:${chain.id}`,
        createdAt: chain.landedAt ?? chain.steps.at(-1)?.endedAt ?? chain.createdAt,
        chain,
        projectRoot: ownership.projectRoot,
        cards: [],
        actions: [
          ...(chain.status === 'landed'
            ? (['mark-done'] as const)
            : (['retry', 'stop-chain'] as const)),
          ...(run ? (['open'] as const) : [])
        ]
      })
    }
    // A waiting-approval run shows once nothing it waits on is pending (denied or expired).
    const waiting = new Set(pending.map((a) => a.runId))
    for (const run of this.listRuns({ states: ['interrupted', 'parked', 'waiting-approval'] })) {
      // A Tell Familiar… turn cut off is told again, not resumed: its steer card says so.
      if (run.recovery?.resolution || run.recovery?.supervise || stepRuns.has(run.id)) continue
      if (run.state === 'waiting-approval' && waiting.has(run.id)) continue
      items.push({
        kind: 'run',
        id: `run:${run.id}`,
        createdAt: run.finishedAt ?? run.startedAt ?? run.createdAt,
        run,
        // Continue in chat needs the run's branch (§13 Q6).
        actions: run.recovery?.branch
          ? ['resume', 'discard', 'continue', 'open']
          : ['resume', 'discard', 'open']
      })
    }
    for (const offer of this.listCatchUpOffers()) {
      items.push({
        kind: 'catch-up',
        id: `catch-up:${offer.sourceId}`,
        createdAt: offer.offeredAt,
        offer,
        actions: ['run-now', 'skip']
      })
    }
    const brief = this.getBrief(today)
    if (brief) {
      items.push({
        kind: 'brief',
        id: `brief:${brief.day}`,
        createdAt: brief.createdAt,
        brief,
        actions: ['open']
      })
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }
}
