// shared/familiar/types.ts — the Familiar data shapes (spec-familiar §3, §5.3,
// §5.6, §6, §7, D13, D14), shared by the main-process host, its store, the
// PolicyGate and the renderer. Frozen here so the RunEngine, approvals and
// panel cards can build against them in parallel.

import type { AgentBrand } from '../adapters/types'
import type { ArtifactType } from '../artifacts'
import type { ContextCardType } from '../contextCards'
import { agentBrandLabel } from '../agentBrands'
import type { ReasoningEffort } from '../modelCapabilities'
import type { RouteDecision, Tier } from '../delegate/route'

// ── Policy vocabulary (§6) ───────────────────────────────────────────────────

/**
 * The §6 action classes, plus `unknown` for a tool the classifier cannot name
 * (an unknown MCP tool, a new connector tool). `unknown` is always `ask`.
 */
export type ActionClass =
  | 'read'
  | 'worktree-write'
  | 'run-checks'
  | 'shell-other'
  | 'pm-write'
  | 'start-run'
  | 'draft'
  | 'push'
  | 'open-pr'
  | 'comment'
  | 'merge'
  | 'send'
  | 'spend-over'
  | 'card-done'
  | 'config'
  | 'money'
  // A tool on an MCP server the access trusts at `all` (§6, amended 2026-10-30).
  | 'mcp-trusted'
  | 'unknown'

/** §6 tiers. `auto-report` is the spec's `auto + report`. */
export type PolicyTier = 'auto' | 'auto-report' | 'ask' | 'never'

/**
 * How far an access trusts one MCP server (§6, amended 2026-10-30): `read`
 * makes all of its tools `read`, `all` makes them `mcp-trusted` (auto +
 * report). Never reaches Kleron's own tools or the claude.ai connector table.
 */
export type McpTrustLevel = 'read' | 'all'

export interface McpTrust {
  /** The server's name as the agent reports it (`nuxt-ui-remote`). */
  server: string
  level: McpTrustLevel
}

/** A per-class tier override. The hard-coded `never` set ignores it. */
export type TierOverrides = Partial<Record<ActionClass, PolicyTier>>

/** Outward git/GitHub actions that grants match on target and remote (D13). */
export type GitGrantAction = 'push' | 'open-pr' | 'merge' | 'comment'

/** What approving a queued call would mint (a grant without its id). */
export type GrantSpec =
  | { kind: 'git'; action: GitGrantAction; target: string; remote: string }
  | { kind: 'payload'; action: ActionClass; tool: string; payloadHash: string }

/** The approval a `deny-queue` decision asks the approvals layer to store. */
export interface ApprovalRequest {
  action: ActionClass
  brand: AgentBrand
  tool: string
  /** What the agent tried, for the inbox (`git push origin familiar/x`). */
  summary: string
  /** Why the agent wants it, in its words; the feed shows "No reason given" without one. */
  why?: string
  /** What changes for you if it goes ahead, in the agent's words (`kleron_familiar_request`). */
  impact?: string
  /** The grant an approval mints. */
  grant: GrantSpec
}

// ── Identity (§5.3 `familiar`) ───────────────────────────────────────────────

/** The one Familiar: a name and a one-line role, no persona (D1). */
export interface FamiliarIdentity {
  name: string
  role: string
  createdAt: number
  /** The look you picked (spec-familiar-avatar §9); null is the default look. */
  avatar: FamiliarAvatar | null
}

// ── Avatar (spec-familiar-avatar) ────────────────────────────────────────────

export const FAMILIAR_SPECIES_IDS = ['cat', 'fox', 'rabbit', 'bear', 'owl', 'frog'] as const
export type FamiliarSpeciesId = (typeof FAMILIAR_SPECIES_IDS)[number]

export const FAMILIAR_FUR_COLORS = [
  'midnight',
  'amber',
  'orange',
  'rose',
  'pink',
  'violet',
  'indigo',
  'sky',
  'teal',
  'emerald',
  'lime',
  'stone',
  'slate'
] as const
export type FamiliarFurColor = (typeof FAMILIAR_FUR_COLORS)[number]

export const FAMILIAR_EYE_COLORS = [
  'ink',
  'amber',
  'lime',
  'emerald',
  'sky',
  'violet',
  'rose'
] as const
export type FamiliarEyeColor = (typeof FAMILIAR_EYE_COLORS)[number]

export const FAMILIAR_TONES = ['pastel', 'soft', 'rich'] as const
export type FamiliarTone = (typeof FAMILIAR_TONES)[number]

/** What Familiar looks like: an animal, its fur, how rich the fur is, and its accent. */
export interface FamiliarAvatar {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  /**
   * The accent colour. Named `eye` because it began as eye colour and stored
   * looks keep the key; each animal paints it on its own part (kit.ts `accent`).
   */
  eye: FamiliarEyeColor
  tone: FamiliarTone
}

// ── Project access and directives (§7) ─────────────────────────────────────────────────────────

export type AccessKind = 'project' | 'personal'
export type AccessStatus = 'draft' | 'active' | 'paused'

/**
 * Where a project access reports (D7, §5.8). `desktop` always; `push` (P9) and
 * `connector`, the chat app (spec-familiar-connectors C11), unless switched off.
 */
export type FamiliarChannel = 'desktop' | 'push' | 'connector' | 'email'

/** A local wall-clock window, `HH:MM` 24h, in the schedule's zone. */
export interface WallTimeWindow {
  start: string
  end: string
}

/** 0 = Sunday … 6 = Saturday, as `Date#getDay`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** One recurring job on a directive's schedule: an upkeep check, or a request (spec-familiar-p3 §4.2). */
export type ScheduledJob = UpkeepJob | RequestJob

/** An upkeep template on a cadence. WS31-20 edits and runs them. */
export interface UpkeepJob {
  id: string
  kind: 'upkeep'
  templateId: string
  weekdays: Weekday[]
  /** Wall times it fires at, `HH:MM` 24h in the schedule's zone. */
  times: string[]
  enabled: boolean
  /** The template's numeric options (`staleDays`); a missing key uses the template default. */
  options?: Record<string, number>
  /** Overrides the directive's agent for this job's runs (WS31-26). Collect templates ignore it. */
  agent?: AgentChoice
}

/**
 * A recurring request (P3, P4): each slot opens a request on `text` under the
 * directive, with the context cards it was asked with. Adding one is a loosen
 * proposal; the scheduler fires it like an upkeep job.
 */
export interface RequestJob {
  id: string
  kind: 'request'
  /** What each fire asks the supervisor, in words. */
  text: string
  /** The context cards it was scheduled with, as a snapshot. */
  pins: RequestContextPin[]
  weekdays: Weekday[]
  times: string[]
  enabled: boolean
}

/** The most a scheduled request's text holds. */
export const REQUEST_JOB_TEXT_MAX = 2_000

/**
 * When a scheduled request fires (P3): once at an instant, or on a wall-clock
 * cadence in an IANA zone. No cron syntax anywhere.
 */
export type RequestWhen =
  | { kind: 'once'; at: number }
  | { kind: 'recurring'; weekdays: Weekday[]; times: string[]; zone: string }

/** Whether a job's fires are a subset of another's: every day and time it has, the other has too. */
function firesWithin(
  job: Pick<ScheduledJob, 'weekdays' | 'times' | 'enabled'>,
  of: Pick<ScheduledJob, 'weekdays' | 'times' | 'enabled'>
): boolean {
  if (!job.enabled) return true
  return (
    of.enabled &&
    job.weekdays.every((d) => of.weekdays.includes(d)) &&
    job.times.every((t) => of.times.includes(t))
  )
}

/**
 * Whether a schedule edit spends more unasked (SK6, P4), so it needs your
 * Approve again: a new job, more fires on one, a changed upkeep check, or a
 * changed zone, hours or catch-up rule. A removed, disabled or narrower job
 * only tightens, and a request job's new words or pins don't add fires.
 */
export function scheduleLoosens(
  prior: DirectiveSchedule | null | undefined,
  next: DirectiveSchedule | null | undefined
): boolean {
  if (!next?.jobs.length) return false
  if (!prior) return true
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
  if (
    prior.timezone !== next.timezone ||
    !same(prior.workingHours, next.workingHours) ||
    !same(prior.quietPeriods, next.quietPeriods) ||
    prior.offerCatchUp !== next.offerCatchUp
  ) {
    return true
  }
  return next.jobs.some((job) => {
    const was = prior.jobs.find((j) => j.id === job.id)
    if (!was || was.kind !== job.kind) return job.enabled
    if (
      job.enabled &&
      job.kind === 'upkeep' &&
      was.kind === 'upkeep' &&
      (job.templateId !== was.templateId ||
        !same(job.options ?? {}, was.options ?? {}) ||
        !same(job.agent ?? null, was.agent ?? null))
    ) {
      return true
    }
    return !firesWithin(job, was)
  })
}

// ── Upkeep (D4, §12 P2) ──────────────────────────────────────────────────────

export type UpkeepSeverity = 'info' | 'warn' | 'high'

/**
 * One thing an upkeep template found. `key` is stable across runs, so the same
 * finding dedupes to one triage card. `title` and `body` may quote repo
 * content (branch names, commit text) and are treated as untrusted (D19).
 */
export interface UpkeepFinding {
  key: string
  severity: UpkeepSeverity
  title: string
  body: string
}

/** A numeric template option the directive form edits per job. */
export interface UpkeepOptionSpec {
  key: string
  label: string
  description: string
  default: number
  min: number
  max?: number
}

/** What the renderer knows about a template (the directive form's Upkeep step). */
export interface UpkeepTemplateInfo {
  id: string
  title: string
  description: string
  /** `collect` runs in the host with no agent; `agent` is a RunEngine run. */
  kind: 'collect' | 'agent'
  defaultCadence: { weekdays: Weekday[]; times: string[] }
  options: UpkeepOptionSpec[]
  /** The agent the form suggests for the job (a hint, never applied on its own). */
  suggestedAgent?: AgentChoice
}

/** What a manual model catalog refresh found (WS31-22), for its toast. */
export interface CatalogRefreshSummary {
  /** Models added, retired, repriced or resized since the last refresh. */
  changes: number
  /** Models in use that were retired or repriced by 20% or more. */
  inUse: number
  /** Catalog sources it couldn't read this time. */
  failed: string[]
}

/** The upkeep job a `schedule` run belongs to. */
export interface RunJob {
  jobId: string
  templateId: string
  /** The template's title when the run was queued, for the Runs tab. */
  title: string
  catchUp: boolean
  /** When the job last fired before this run (`schedule_state`); null on its first run. */
  previousRunAt: number | null
}

/** A directive's schedule (§5.4): local wall time plus an IANA zone. */
export interface DirectiveSchedule {
  /** IANA zone the wall times are in (`Europe/Berlin`). */
  timezone: string
  /** Scheduled runs only start inside these hours (Krew D51). */
  workingHours: WallTimeWindow | null
  quietPeriods: WallTimeWindow[]
  /** Offer the catch-up run in the inbox instead of running it on its own. */
  offerCatchUp: boolean
  jobs: ScheduledJob[]
}

/**
 * How a project access's Claude runs are billed (D9, WS31-25). `subscription` waits
 * past the quota reserve, `api` bills the Anthropic API key in Settings →
 * Providers → Claude, and `overflow` uses the subscription until a window passes
 * the reserve, then the key.
 */
export type ClaudeBilling = 'subscription' | 'api' | 'overflow'

/** What one run was billed to; `overflow` resolves to one of these at admission. */
export type RunBilling = 'subscription' | 'api'

/** A new project access's Claude billing. */
export const DEFAULT_CLAUDE_BILLING: ClaudeBilling = 'overflow'

/** A project access's daily allowance (§7). Defaults come from `familiar.*` settings. */
export interface AccessAllowance {
  runsPerDay: number
  /** Wall-clock limit per run, with one safe retry. */
  runTimeoutMinutes: number
  /** Cap on paid spend per day: the HTTP brands and API-billed Claude runs. */
  dailyCapUsd: number
  /** Unset on accesses saved before WS31-25, which read as `subscription`. */
  claudeBilling?: ClaudeBilling
}

/** The allowance's Claude billing, with old accesses on the subscription. */
export function claudeBillingOf(allowance: AccessAllowance): ClaudeBilling {
  return allowance.claudeBilling ?? 'subscription'
}

/** An effort a Familiar run can ask for; `none` isn't one any agent CLI takes. */
export type FamiliarEffort = Exclude<ReasoningEffort, 'none'>

/**
 * The agent a project access's, a directive's or a job's runs dispatch to (D9, WS31-26). `id` is
 * `<brand>:<model>` as `resolveLocalAgent` reads it, or a bare brand for the
 * brand's CLI default. Unset effort is the CLI's default.
 */
export interface AgentChoice {
  id: string
  effort?: FamiliarEffort
}

/** A run with no agent anywhere runs Claude on its CLI default model. */
export const FAMILIAR_DEFAULT_AGENT_ID = 'claude'

/**
 * The agent picker's "Route through the profile" choice (WS31-27): admission
 * asks the directive's routing profile for the run's model. Its effort, when
 * set, goes on whatever model the router picks.
 */
export const FAMILIAR_ROUTED_AGENT_ID = 'route'

/**
 * How the directive's routing profile picked a routed run's model (WS31-27).
 * `model` and `tier` are what the run ran on last: after an escalation they
 * are the next model up, and `escalatedFrom` is the one that failed.
 */
export interface RunRoute {
  /** The routing profile's name. */
  profile: string
  /** Delegate id (`<brand>:<model>`); unset when the run fell back. */
  model?: string
  tier?: Tier
  confidence?: number
  source?: RouteDecision['source']
  reasons: string[]
  /** Models up the ladder an escalation may rerun on, best first. */
  escalationPath?: { model: string; tier: Tier }[]
  /** Why routing found no model the run could use; it ran on the fallback agent. */
  fellBack?: string
  /** The model a failed attempt ran on, when the run escalated. */
  escalatedFrom?: string
}

/**
 * Brands an access, directive, job or resumed run may pick (WS31-26). A brand joins once
 * a live Familiar run on it has passed gate denials, the `kleron_familiar_*`
 * tools, findings, and cost and quota accounting; note the check on WS31-26.
 * Kiro joined in WS31-81, Cursor in WS31-82, Ollama and OpenRouter in WS31-83
 * (per brand; each run's model must still call tools and hold
 * FAMILIAR_MIN_CONTEXT_TOKENS). Codex, Vercel AI Gateway and Kimi passed the
 * WS31-1 gate probe only. Antigravity can be gated on a key or Vertex sign-in since
 * WS40-10, but hasn't had that live Familiar run.
 */
export const FAMILIAR_VERIFIED_BRANDS: readonly AgentBrand[] = [
  'claude',
  'kiro',
  'cursor',
  'ollama',
  'openrouter'
]

/** A run reads a repo and holds a long turn: a model with a known smaller window can't. */
export const FAMILIAR_MIN_CONTEXT_TOKENS = 64_000

/** The brand part of a `<brand>:<model>` id; the whole id when it is a bare brand. */
export function agentIdBrand(id: string): string {
  const colon = id.indexOf(':')
  return colon > 0 ? id.slice(0, colon) : id
}

/**
 * A run's model for the Runs tab and the brief: `Sonnet 5.5 · medium`, a
 * Claude CLI model read back to its name, or `Claude default` for a bare
 * brand. Null on a run that never recorded one.
 */
export function runAgentLabel(r: Pick<RecoveryRecord, 'agentId' | 'effort'>): string | null {
  if (!r.agentId) return null
  const brand = agentIdBrand(r.agentId)
  const model = r.agentId.slice(brand.length + 1)
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(model)
  const name = claude
    ? `${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`
    : model || `${agentBrandLabel(brand)} default`
  return r.effort ? `${name} · ${r.effort}` : name
}

/**
 * A routed run's line for the Runs tab (WS31-27): `Routed: Sonnet 5.5
 * (standard)`, or why it fell back. Null on a run that wasn't routed.
 */
export function runRouteLabel(r: Pick<RecoveryRecord, 'agentId' | 'route'>): string | null {
  const route = r.route
  if (!route) return null
  if (route.fellBack || !route.model) return 'Routing fell back'
  const name = runAgentLabel({ agentId: r.agentId ?? route.model }) ?? route.model
  const tier = route.tier ? ` (${route.tier})` : ''
  return `Routed: ${name}${tier}${route.escalatedFrom ? ', escalated' : ''}`
}

/**
 * Project access (spec-familiar-sidekick SK5, §5): the ceiling for one
 * project, or the personal one. It holds what Familiar may spend and do there;
 * its directives scope the work under it. Stored in the `project_access`
 * table; runs, the ledger and ownerships carry its id as `accessId`.
 */
export interface ProjectAccess {
  id: string
  /** The project's display name. */
  name: string
  kind: AccessKind
  /** The project's main checkout; null for the personal access (bound to `userData/familiar/personal/`). */
  projectRoot: string | null
  status: AccessStatus
  allowance: AccessAllowance
  /** The agent its runs use unless a directive, a job or the card picks one; null is the Claude default. */
  agent: AgentChoice | null
  /** Routing profile id for delegate steps; null uses the default profile. */
  routingProfile: string | null
  /** The ceiling: no directive may loosen past these (SK6). */
  tierOverrides: TierOverrides
  /** MCP servers whose tools need no approval; absent trusts none. */
  trustedMcp?: McpTrust[]
  /** Event sources switched on for this project (spec-familiar-p3 §4.4); absent is none, the default. */
  eventSources?: EventSourceId[]
  channels: FamiliarChannel[]
  /**
   * Commands a chain runs in the worktree root to check each step
   * (spec-familiar-chains), e.g. `npm run lint`. Empty runs none.
   */
  checks: string[]
  /** Card labels, besides `verification`, that keep a card for a human (CH1). */
  humanLabels?: string[]
  /** When you last approved it. Changes to allowance, agent or tiers clear it (§7). */
  approvedAt: number | null
  createdAt: number
  updatedAt: number
}

/** A directive's state. `draft` waits for an approval it needs (SK6). */
export type DirectiveStatus = 'live' | 'draft' | 'paused'

/**
 * Where a request came from (spec-familiar-sidekick §4.1, spec-familiar-p3 §4.4).
 * `connector` is a Tell sent from the chat app (spec-familiar-connectors C10).
 */
export type RequestSource = 'tell' | 'ui' | 'chat' | 'schedule' | 'event' | 'connector'

/** Who filed a request, in the §4.4 order: the first that applies wins. */
export type FilingBy = 'explicit' | 'supervisor' | 'rule' | 'jev' | 'default'

/**
 * How a request was filed to its directive (SK7, §4.4): `explicit` (an @ pin,
 * a scope, a re-file), the `supervisor` turn's own call, one directive's match
 * `rule`, `jev`'s choice, or the access's `default` (Sidekick).
 */
export interface RequestFiling {
  by: FilingBy
  directiveId: string
  /** Jev's confidence in its pick, 0–1. */
  confidence?: number
  /** The decision transport Jev answered over. */
  transport?: string
  /** One line: why it landed here (the rule that matched, why Jev was passed over). */
  reason?: string
  /** Jev is still deciding: its turn waits, and the default stands in. */
  pending?: true
}

/** Jev's pick files a request only at or above this confidence (§4.4). */
export const FILING_CONFIDENCE_MIN = 0.6

/**
 * Whether a request was opened by something other than its owner (§4.4, open
 * question 4, resolved 2026-10-30): a chat agent's hand-off, or an event whose
 * content came from outside (spec-familiar-p3 P7). Your own Tell and UI
 * hand-offs are trusted whatever they pin; pinned content is still fenced as
 * data in the prompt (D19). An untrusted request is auto-filed only into
 * directives no broader than the default.
 */
export function untrustedRequest(fields: Pick<RequestCardFields, 'source'>): boolean {
  return fields.source === 'chat' || fields.source === 'event'
}

/** One thing a request was pinned to when it was opened, as its chip read. */
export interface RequestPin {
  kind: 'run' | 'chain' | 'directive' | 'access'
  id: string
  label: string
}

/**
 * A context card the owner pinned in Tell Familiar…, as the request keeps it
 * for display (SK10, §4.6): an image keeps its attachment path, never its data.
 */
export interface RequestContextPin {
  type: ContextCardType
  title: string
  summary?: string
  path?: string
}

/**
 * What opened a request the owner didn't ask for in words (spec-familiar-p3
 * §4.1, §5): a schedule's slot, which the scheduler fired or caught up, or an
 * event a source saw.
 */
export interface RequestOrigin {
  schedule?: { sourceId: string; slotAt: number; catchUp?: boolean }
  event?: RequestEventOrigin
}

// ── Event sources (spec-familiar-p3 P6–P8, §4.4) ─────────────────────────────

/** The event sources (spec-familiar-p3 §4.4). */
export const EVENT_SOURCE_IDS = ['ci', 'board', 'gh-inbound', 'release'] as const

export type EventSourceId = (typeof EVENT_SOURCE_IDS)[number]

/** One thing an event source saw, as the host words it. */
export interface FamiliarEvent {
  source: EventSourceId
  /** `check-failed`, `check-passed`, …: what a directive's `match.events` names. */
  kind: string
  /** Dedupe key, unique per source and project: a second poll that sees it again opens nothing. */
  key: string
  /** A short headline the host wrote, never the event's own text. */
  title: string
  url?: string
  /** What the event says (a log tail, a title): untrusted, fenced in the prompt (D19). */
  payload: string
  /**
   * Set on an event that settles earlier ones (a re-run that passed): the
   * `key` prefix of the events it settles. Their requests get `title` as an
   * update, and no request opens for it.
   */
  settles?: string
  /** With `settles`: the requests it settles are withdrawn if they haven't started, not updated. */
  withdraws?: boolean
  /** The one directive whose rule it matched (a board trigger): filed there explicitly. */
  directiveId?: string
  /** Context cards its request is opened with (the board card it's about). */
  context?: RequestContextPin[]
  /** The board trigger it fired, for `match.board` when filing picks among several directives. */
  board?: BoardTrigger
}

/** What a board event fired on (`match.board`): the label it gained or the column it entered. */
export interface BoardTrigger {
  label?: string
  column?: string
}

/** A request's event origin: which event opened it, with its payload for the card's Details. */
export interface RequestEventOrigin {
  source: EventSourceId
  kind: string
  key: string
  url?: string
  /** The payload as fenced to the turn, clipped; shown behind Details. */
  payload?: string
  /** Several events folded into this one request (a quiet period, the daily cap). */
  count?: number
}

/**
 * A deferred request (P3): one the owner asked for at a later time, which
 * waits as a `scheduled` request card until `at`, then opens its first turn.
 */
export interface DeferredRequest {
  id: string
  requestId: string
  accessId: string
  directiveId: string
  text: string
  at: number
  firedAt: number | null
  createdAt: number
}

/** A deferred request's scheduler source id; `Scheduler.nextByAccess` reads the access back out. */
export function deferredSourceId(d: Pick<DeferredRequest, 'accessId' | 'id'>): string {
  return `access:${d.accessId}:deferred:${d.id}`
}

/** What a `request` card holds beyond its thread (§4.1, §5). */
export interface RequestCardFields {
  source: RequestSource
  filing: RequestFiling
  pins: RequestPin[]
  /** The context cards sent with the ask, shown on its "you" bubble. */
  context?: RequestContextPin[]
  /** Source `chat`: the chat whose agent handed it over (§4.8), for its "from" link. */
  conversationId?: string
  /** Opened by the host (a schedule), not by your words; its first update is the host's. */
  origin?: RequestOrigin
  /** The brief's request: the feed pins it until it's read (P2). */
  digest?: { day: string }
}

/** Whether a feed card is the brief's digest: the legacy `digest` card, or the brief's request. */
export function isDigestCard(card: Pick<FamiliarCard, 'kind' | 'request'>): boolean {
  return card.kind === 'digest' || !!card.request?.digest
}

/** The id of the brief's request for `day`: one per day, so a rewrite lands on the same thread. */
export function briefRequestId(day: string): string {
  return requestCardId(`brief-${day}`)
}

/** What `kleron_familiar_result` tells a chat agent about its hand-off (§4.8). */
export interface ChatRequestResult {
  requestId: string
  /** `working` while any run under it is queued or running; else its latest turn's state. */
  state: 'working' | Exclude<RunState, 'queued' | 'running'>
  /** Familiar's latest words on the request; "Not answered yet" before its first turn. */
  headline: string
  body?: string
  /** The runs it started, with each one's latest headline. */
  runs: { runId: string; title: string | null; state: RunState; headline?: string }[]
  attachments: FamiliarAttachment[]
}

/** What a directive's match rules file to it (§4.4). */
export interface DirectiveMatch {
  labels?: string[]
  workstreams?: string[]
  sources?: RequestSource[]
  /** Event kinds (`check-failed`) an event request must be (spec-familiar-p3 §4.4). */
  events?: string[]
  /**
   * Board triggers (§4.4 `board`): a card that gains one of these labels or
   * enters one of these columns (ids) opens a request here.
   */
  board?: { labels?: string[]; columns?: string[] }
}

/** A directive's own caps, charged alongside its access's (SK6). Unset is no cap of its own. */
export interface DirectiveBudget {
  dailyCapUsd?: number
  runsPerDay?: number
}

/** The seeded default directive's name. */
export const SIDEKICK_DIRECTIVE_NAME = 'Sidekick'

/**
 * A directive (SK5, §5): one scope of work under a project access. Many are
 * live at once, and every run carries the one it works under. It can only
 * narrow its access (SK6).
 */
export interface Directive {
  id: string
  accessId: string
  name: string
  /** One line; Jev's option criterion and the supervisor snapshot's label. */
  purpose: string
  /** The markdown brief: goals (card filter or cards), exclusions, acceptance criteria. */
  body: string
  status: DirectiveStatus
  /** The access's fallback directive until filing (§4.4) picks one. One per access. */
  isDefault: boolean
  match?: DirectiveMatch
  /** Swaps the access's agent for this directive's runs; needs approval. */
  agent?: AgentChoice
  routingProfile?: string
  /** Tighten-only, checked against the access ceiling. */
  tierOverrides?: TierOverrides
  /**
   * Narrow-only: the access's trusted servers this directive keeps, each at
   * or below the access's level. Absent keeps the access's list whole.
   */
  trustedMcp?: McpTrust[]
  budget?: DirectiveBudget
  /** Null until it is scheduled; scheduling needs approval. */
  schedule?: DirectiveSchedule | null
  /** Needed only when it schedules or overrides the agent (SK6). */
  approvedAt: number | null
  createdAt: number
  updatedAt: number
}

/**
 * SK6: a directive needs approval only when it spends unasked (a scheduled
 * job) or swaps the agent. Anything else only narrows, so it is live on save.
 */
export function directiveNeedsApproval(
  d: Pick<Directive, 'agent'> & { schedule?: DirectiveSchedule | null }
): boolean {
  return !!d.agent || !!d.schedule?.jobs.length
}

/**
 * Whether saving `next` over `prior` sends a directive that asks (SK6) back for
 * your Approve: a new one, a swapped agent, or a schedule that loosens.
 */
export function directiveChangedAsk(
  prior: Pick<Directive, 'agent' | 'schedule'> | null,
  next: Pick<Directive, 'agent'> & { schedule?: DirectiveSchedule | null }
): boolean {
  if (!prior) return true
  return (
    JSON.stringify(prior.agent ?? null) !== JSON.stringify(next.agent ?? null) ||
    scheduleLoosens(prior.schedule, next.schedule)
  )
}

/**
 * What a directive form saves. Omit `id` to create one under `accessId`; it is
 * live at once unless it schedules or swaps the agent (SK6). Omitted fields
 * keep the directive's on an edit; null clears them.
 */
export interface DirectiveInput {
  id?: string
  accessId: string
  name: string
  purpose?: string
  body: string
  match?: DirectiveMatch | null
  agent?: AgentChoice | null
  routingProfile?: string | null
  tierOverrides?: TierOverrides
  /** Null keeps the access's list whole. */
  trustedMcp?: McpTrust[] | null
  budget?: DirectiveBudget | null
  schedule?: DirectiveSchedule | null
}

/**
 * What a run works under (SK5): its project access, the ceiling, and the
 * directive it was filed to, which gives the name, brief and schedule. Any
 * agent or profile on the directive wins, and each tier is the stricter of
 * the two (`scopeAgent`, `scopeTiers` and friends in the main store).
 */
export interface RunScope {
  access: ProjectAccess
  directive: Directive
}

/**
 * What the Project access form saves (SK5): the ceiling alone. Omit `id` to
 * create one as a draft, with Sidekick seeded as its default directive.
 * Changing the project, allowance, agent, tiers or checks sends it back for
 * re-approval (§7).
 */
export interface ProjectAccessInput {
  id?: string
  name: string
  projectRoot: string
  allowance: AccessAllowance
  /** Omitted keeps the access's agent; null is the Claude default. */
  agent?: AgentChoice | null
  routingProfile: string | null
  tierOverrides: TierOverrides
  /** Omitted keeps the access's checks (a new access has none). */
  checks?: string[]
  /** Omitted keeps the access's human labels. */
  humanLabels?: string[]
  /** Omitted keeps the access's trusted MCP servers. */
  trustedMcp?: McpTrust[]
  /** Omitted keeps the access's event sources. */
  eventSources?: EventSourceId[]
  /** Omitted keeps the access's channels. */
  channels?: FamiliarChannel[]
}

/** A personal goal. Project goals are kanban cards, referenced by ULID. */
export interface FamiliarGoal {
  id: string
  accessId: string
  title: string
  body: string
  status: 'open' | 'done' | 'dropped'
  createdAt: number
  updatedAt: number
}

// ── Runs (§3, §5.6) ──────────────────────────────────────────────────────────

/**
 * What started a run (§3). Command palette "Run now…" is a `goal` trigger;
 * `steer` is a supervisor turn Tell Familiar… started (spec-familiar-summary §5).
 */
export type RunTrigger = 'goal' | 'schedule' | 'repo-event' | 'ticket-event' | 'resume' | 'steer'

/**
 * Where a run is (§5.3). `parked` covers every block other than an approval
 * (connector auth, a claim conflict, a budget hit, Familiar disabled): the
 * recovery record's `stopReason` says which.
 */
export type RunState =
  | 'queued'
  | 'running'
  | 'waiting-approval'
  | 'parked'
  | 'done'
  | 'failed'
  | 'interrupted'

/** What a run leaves behind to resume from (§3, as in Krew). */
export interface RecoveryRecord {
  stage?: string
  executor?: string
  /** The executor's handle for the last attempt (`local-agent:<runId>:…`), not the CLI's id. */
  sessionId?: string
  /** The agent the run dispatched to (`claude`, `claude:<model>`, …); a resume keeps it. */
  agentId?: string
  /** The run's scratch folder for logs and temp files; a resume keeps it. */
  scratch?: string
  /** The effort it asked for (WS31-26); unset is the CLI's default. */
  effort?: FamiliarEffort
  /** The agent CLI's own session id, when the brand reports one; Continue in chat forks it. */
  cliSessionId?: string
  /** What the run was billed to (WS31-25); unset on runs before it, which used the subscription. */
  billing?: RunBilling
  /** Set on a run whose agent was "Route through the profile" (WS31-27). */
  route?: RunRoute
  notes?: string[]
  worktree?: string
  /** The run's branch in the Familiar worktree (`wt/familiar-<card>`). */
  branch?: string
  /** The commit the branch was cut from; `commits` are the ones made since. */
  base?: string
  commits?: string[]
  dirtyFiles?: string[]
  stopReason?: string
  /**
   * Set once you act on a stopped run, which takes it out of the inbox.
   * `skipped`: you skipped its card on the chain it was a step of.
   */
  resolution?: 'resumed' | 'discarded' | 'continued' | 'skipped'
  /** The `resume` run that picked this one up. */
  resumedBy?: string
  /**
   * Resumes in a row that approvals started on their own to reach this run
   * (`familiar.maxApprovalResumes`). Your own Resume starts it over.
   */
  approvalResumes?: number
  /** Grants a run parked by that cap still holds; your Resume starts with them. */
  heldGrants?: (GrantSpec & { id: string })[]
  /** The chat you continued this run in (§13 Q6). */
  continuedIn?: string
  /** Set on a run that is one step of a chain (spec-familiar-chains §5). */
  chain?: { chainId: string }
  /**
   * Set on a chain step's retry: why the attempt before it failed, your note,
   * and the chain coordinator's guidance (CH7).
   */
  previousAttempt?: ChainFailure & { note?: string; guidance?: string }
  /** The reason the run gave `kleron_task_blocked`, when it called it. */
  blocked?: string
  /** Set on a chain's land run (spec-familiar-chains §4.6): it asks to push the phase branch and open the PR. */
  land?: true
  /**
   * The owner's instructions to this run (`RunEngine.steer`), oldest first.
   * Every start of it gets them ahead of its prompt, and its resume carries them.
   */
  steers?: string[]
  /**
   * Set on a supervisor turn (`trigger: 'steer'`): the owner's prompt and its
   * scope. A chain coordinator turn is one with source `chain`: the host
   * started it on `coordinate`, and `text` is the host's line, not the owner's.
   */
  supervise?: SuperviseInput & {
    source?: 'chain'
    coordinate?: ChainCoordinate
    /** A reply on a request: the turn before it, and the CLI session it resumes (SK4). */
    follows?: { runId: string; cliSessionId?: string }
  }
  /**
   * Set on a goal run a supervisor turn started (`kleron_familiar_start`,
   * spec-familiar-sidekick §4.5): it has no card (`goalRef: null`), so this is
   * its goal. `worktree: false` is PM-only work on the project's board, wiki
   * and artifacts, which runs from the main checkout and changes no files.
   */
  goal?: SidekickGoal
  /** A queued run the owner paused: admission skips it until it is resumed. */
  held?: true
  /** When the owner moved a queued run to the front; the newest goes first. */
  priority?: number
}

/** A card-less goal run's goal (`RecoveryRecord.goal`). */
export interface SidekickGoal {
  title: string
  brief: string
  worktree: boolean
}

/** How long a `kleron_familiar_start` title and brief may be. */
export const SIDEKICK_TITLE_MAX = 120
export const SIDEKICK_BRIEF_MAX = 8_000

/** What a Tell Familiar… prompt is pinned to (S8): one run, one project access, one chain, or none. */
export type SuperviseScope = { runId: string } | { accessId: string } | { chainId: string }

/** One owner prompt for a supervisor turn (spec-familiar-summary S9, §4.5). */
export interface SuperviseInput {
  text: string
  scope?: SuperviseScope
  /** The directive the turn works under (SK5); its access's default when omitted. */
  directiveId?: string
  /** Where the ask came from, its request card's `source`; `tell` when omitted. */
  origin?: RequestSource
  /** What it was pinned to, as the owner saw it, for the request card. */
  pins?: RequestPin[]
  /** The pinned context cards, serialized; the prompt fences it as data (D19). */
  context?: string
  /** Those cards as the request card shows them. */
  contextPins?: RequestContextPin[]
  /** Labels of what it was handed over with (a kanban card's), for the match rules (§4.4). */
  labels?: string[]
  /** Its workstream tag (`WS31`), for the match rules. */
  workstream?: string
  /** Hand to Familiar…'s Ask / Run choice (§4.5); unset leaves it to the supervisor. */
  mode?: SuperviseMode
  /** Origin `chat`: the conversation whose agent handed it over (§4.8). */
  conversationId?: string
}

/**
 * Ask: the supervisor turn does the work itself. Run: the owner wants it
 * carried out as a run (spec-familiar-sidekick §4.5).
 */
export const SUPERVISE_MODES = ['ask', 'run'] as const

export type SuperviseMode = (typeof SUPERVISE_MODES)[number]

/** How much serialized context one supervisor turn takes. */
export const SUPERVISE_CONTEXT_MAX_CHARS = 200_000

/** What `kleron_familiar_run_control` does to a run. */
export const RUN_CONTROL_ACTIONS = ['pause', 'stop', 'resume', 'requeue', 'prioritize'] as const

export type RunControlAction = (typeof RUN_CONTROL_ACTIONS)[number]

/** What `kleron_familiar_chain_control` does to a chain: its Pause, Resume and Stop buttons. */
export const CHAIN_CONTROL_ACTIONS = ['pause', 'resume', 'stop'] as const

export type ChainControlAction = (typeof CHAIN_CONTROL_ACTIONS)[number]

/** Whether a run is a supervisor turn Tell Familiar… started, whatever its trigger reads. */
export function isSupervisorRun(run: Pick<Run, 'recovery'>): boolean {
  return !!run.recovery?.supervise
}

/** `RecoveryRecord.executor` of a run the host does itself: an upkeep `collect` check. */
export const HOST_EXECUTOR = 'host'

/** A run the host did itself; what it found goes on a request, not a card of its own (P2). */
export function isHostRun(run: Pick<Run, 'recovery'>): boolean {
  return run.recovery?.executor === HOST_EXECUTOR
}

/**
 * Whether a run is still the one to watch: a resume, discard or skip settles it
 * whatever state it stopped in, since a resumed run keeps that state for its history.
 */
export function isSettledRun(run: Pick<Run, 'recovery'>): boolean {
  return !!run.recovery?.resolution
}

/** A chain coordinator turn's exception; null for every other run (spec-familiar-chains CH7). */
export function coordinateOf(run: Pick<Run, 'recovery'>): ChainCoordinate | null {
  return run.recovery?.supervise?.coordinate ?? null
}

/** Every run a chain took: its steps', its landing's and its coordinator turns'. */
export function chainRunIds(chain: Chain): string[] {
  return [
    ...chain.steps.flatMap((s) => s.runIds),
    ...(chain.landing?.runIds ?? []),
    ...(chain.coordination ?? []).map((c) => c.runId)
  ]
}

/** One wake, from trigger to outcome. */
export interface Run {
  id: string
  /** The project access it bills to. */
  accessId: string
  /** The directive it works under (SK5); the engine always sets it. */
  directiveId?: string
  trigger: RunTrigger
  /** The goal it works: a card ULID or a personal goal id. */
  goalRef: string | null
  state: RunState
  worktree: string | null
  recovery: RecoveryRecord | null
  costUsd: number
  /** On `done`: a summary plus what it changed. */
  summary: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  /** Set on an upkeep run (`trigger: 'schedule'`): the job it ran. */
  job?: RunJob
  /** A supervisor turn's run-scoped overrides; its resume runs copy them, nothing else does. */
  overrides?: RunOverrides
  /**
   * The request card it belongs to (spec-familiar-sidekick §4.1): each of the
   * request's supervisor turns, and every run one of them started.
   */
  requestId?: string
}

/**
 * The card↔conversation binding id a Familiar run holds a card under (§3 Goal,
 * Q5): Familiar is an assignee the way a chat is.
 */
export const FAMILIAR_CONVERSATION_PREFIX = 'familiar:'

export function familiarConversationId(runId: string): string {
  return `${FAMILIAR_CONVERSATION_PREFIX}${runId}`
}

/**
 * A Familiar run's branch is `wt/familiar-<card>` (D15). The `wt/` prefix puts
 * it in `listWorktrees` while the shared Familiar worktree has it checked out.
 */
export const FAMILIAR_BRANCH_PREFIX = 'wt/familiar-'

export function isFamiliarConversationId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(FAMILIAR_CONVERSATION_PREFIX)
}

/** The worktree id of a Familiar branch: `listWorktrees` turns `wt/familiar-x` into `wt-familiar-x`. */
export function familiarWorktreeId(branch: string): string {
  return branch.replace('/', '-')
}

/**
 * Whether a binding's worktree is the shared Familiar worktree, whoever holds
 * the card: Familiar itself, or a chat you continued a run in (§13 Q6).
 */
export function isFamiliarWorktreeId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(familiarWorktreeId(FAMILIAR_BRANCH_PREFIX))
}

/**
 * The Kleron tool set a Familiar session gets (§14.4): `familiar` drops the
 * window and settings tools and adds `kleron_familiar_*`; `personal` also drops
 * the project tools. `supervisor` is a Tell Familiar… turn on a project access:
 * the familiar set, bound to that project, with the run tools
 * (`kleron_familiar_runs`, `_steer`, …) in place of the run's own.
 * `personal-supervisor` is one on the personal access, which has no project:
 * the personal set with the run tools. `coordinator` is a chain coordinator
 * turn: the personal set with only the chain tools (`kleron_familiar_chain_retry`, `_skip`, …).
 */
export type KleronToolProfile =
  | 'familiar'
  | 'personal'
  | 'supervisor'
  | 'personal-supervisor'
  | 'coordinator'

/** Outward actions `kleron_familiar_request` asks for (§5.6 step 4). */
export const FAMILIAR_REQUEST_ACTIONS = [
  'push',
  'open_pr',
  'merge',
  'comment',
  'send_email',
  'calendar',
  'notion_write',
  'spend'
] as const

export type FamiliarRequestAction = (typeof FAMILIAR_REQUEST_ACTIONS)[number]

// ── A run's branch, for the panel (WS31-15) ──────────────────────────────────

export interface RunChangedFile {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  /** Not committed yet: only while the Familiar worktree still holds the branch. */
  uncommitted: boolean
}

/** The PR a run's branch has on GitHub, from `gh pr list --head`. */
export interface RunPullRequest {
  number: number
  url: string
  /** `OPEN`, `CLOSED` or `MERGED`. */
  state: string
  title: string
}

/**
 * Where a run's work lives. Familiar shares one worktree per project and
 * detaches it between runs, so the branch is read from git, not the folder.
 */
export interface RunWorkspace {
  runId: string
  projectRoot: string
  branch: string | null
  base: string | null
  /** False once the branch was discarded, or deleted after its PR merged. */
  branchExists: boolean
  worktree: string | null
  worktreeExists: boolean
  /** The branch the shared worktree has checked out now; null when detached. */
  worktreeBranch: string | null
  /** The branch the project's main checkout is on. */
  checkoutBranch: string | null
  files: RunChangedFile[]
  pr: RunPullRequest | null
  /** Why the PR lookup failed (gh missing or signed out); null when it worked. */
  prError: string | null
}

/** One changed file's two sides, for the review diff. */
export interface RunFileDiff {
  path: string
  original: string
  modified: string
}

/**
 * What `continueInChat` hands the renderer (§13 Q6). Main has already checked
 * the run's branch out in the Familiar worktree and bound the card to the chat.
 */
export interface ContinueInChatPlan {
  projectRoot: string
  taskId: string
  /** The Familiar worktree, now on `branch`: the chat's cwd. */
  cwd: string
  branch: string
  worktreeId: string
  /** The agent the run used; the chat starts on the same brand. */
  agentId: string
  brand: AgentBrand
  /** Set when the brand can fork and the run recorded its CLI session: the chat forks it. */
  fork: { sessionId: string } | null
  /** Everything else starts from this, attached to the chat as context. */
  seed: {
    summary: string | null
    state: RunState
    stopReason: string | null
    notes: string[]
    commits: string[]
    dirtyFiles: string[]
    /** `git diff base` of the branch, clipped to `CONTINUE_DIFF_MAX_CHARS`. */
    diff: string
    diffClipped: boolean
    /** Pending approvals that continuing expired, as their summaries. */
    expiredApprovals: string[]
  }
}

/** A seeded chat gets at most this much of the run's diff; the rest is in Review changes. */
export const CONTINUE_DIFF_MAX_CHARS = 60_000

/** One compact StreamEvent a run emitted (activity capped per run). */
export interface RunEvent {
  runId: string
  seq: number
  /**
   * The seq of the row's last write, from the same counter: equal to `seq`
   * until a tool call's row takes its result. Incremental reads go by it.
   */
  rev: number
  at: number
  /** A compact StreamEvent, or one of the `RunEventBody` variants. */
  event: unknown
}

/**
 * The agent's own activity, condensed (spec-familiar-summary §5). Maps 1:1
 * onto `ToolUsePart` / `ToolResultPart`, so the timeline renders it with
 * ChatToolCard. Text-only entries carry `text`, the start of a finished message.
 * A tool call's row takes `result` and `isError` in place when they arrive.
 */
export interface RunActivityEvent {
  kind: 'activity'
  callId?: string
  toolName?: string
  summary?: string
  toolInput?: Record<string, unknown>
  result?: string
  isError?: boolean
  text?: string
}

/** An owner instruction injected into a run (Tell Familiar…), from the steering card `cardId`. */
export interface RunSteerEvent {
  kind: 'steer'
  message: string
  /** True when it cut the live turn short rather than waiting for it to end. */
  interrupt: boolean
  /** Unset when the instruction came from the run's own Steer… action. */
  cardId?: string
}

/** The longest owner instruction `RunEngine.steer` takes. */
export const STEER_MAX_CHARS = 4000

/**
 * Where a steer went: into the live session as its next turn, ahead of the
 * prompt of a run that hasn't started its turn yet, or onto a `resume` run
 * of a stopped one. `runId` is the run that carries it.
 */
export interface RunSteerResult {
  runId: string
  delivery: 'live' | 'queued' | 'resumed'
}

/** The `RunEvent.event` shapes Familiar writes itself, beside compact StreamEvents. */
export type RunEventBody = RunActivityEvent | RunSteerEvent

// ── Approvals (§3, §5.7, D13, D14) ───────────────────────────────────────────

/**
 * `pending` until you decide; `expired` when the run it belonged to ended
 * first, or `familiar.approvalExpiryHours` passed.
 */
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired'

/**
 * Where an approval was decided, when not in Kleron's window: `connector` is
 * a button in the chat app (spec-familiar-connectors C9, §4). Recorded as
 * `via` on the `familiar:approval` run event.
 */
export type ApprovalVia = 'connector'

/** One notification sent for an approval (§5.8). */
export interface ChannelDelivery {
  channel: FamiliarChannel
  at: number
  ok: boolean
  error?: string
}

/** An `ask`, queued: the exact action and payload, waiting for you. */
export interface Approval extends ApprovalRequest {
  id: string
  runId: string
  /** The exact payload the agent asked to send; `grant` matches its hash. */
  payload: unknown
  payloadHash: string
  status: ApprovalStatus
  createdAt: number
  decidedAt: number | null
  deliveries: ChannelDelivery[]
  /** `why` was written by the host's fallback summary, not the agent (S6). */
  whyByHost?: boolean
}

// ── Memory, ledger, brief (§5.3) ─────────────────────────────────────────────

/**
 * A private memory note for one project access (`kleron_familiar_remember`). A chain
 * run's note names its chain and card; a `handoff` note is scoped to the chain
 * and only reaches that chain's later steps (spec-familiar-chains §4.1).
 */
export interface FamiliarNote {
  id: string
  accessId: string
  body: string
  createdAt: number
  chainId?: string
  taskId?: string
  handoff?: boolean
}

// ── Chains (spec-familiar-chains §4.1, §5) ───────────────────────────────────

export type ChainStatus = 'running' | 'waiting' | 'parked' | 'landing' | 'landed' | 'stopped'

/**
 * Familiar owning one workstream in a project access (CH1). Its chain works
 * the workstream's open cards until you release it.
 */
export interface WorkstreamOwnership {
  id: string
  /** The project access it bills to. */
  accessId: string
  /** The directive its chains work under (SK5); the access's default when unset. */
  directiveId?: string
  /** The access's project root when it was assigned. */
  projectRoot: string
  /** The workstream tag, e.g. `WS31`. */
  workstream: string
  filter?: { labels?: string[]; excludeLabels?: string[] }
  /** Paid spend each landing (one chain, one PR) may reach before its steps hold. */
  capUsd?: number
  status: 'active' | 'released'
  createdAt: number
}

/** What the panel's Assign workstream sends (`familiar:ownerships:own`). */
export interface WorkstreamOwnershipInput {
  accessId: string
  /** The directive its chains work under; the access's default when omitted. */
  directiveId?: string
  workstream: string
  filter?: WorkstreamOwnership['filter']
  capUsd?: number
  /** You confirmed "Run without checks": required when the access has none (CH6). */
  withoutChecks?: boolean
}

/**
 * One access check as the host ran it (CH6). `failures` are normalized lines:
 * `path:line:col message` with the path relative to the worktree, or the bare
 * output line when the tool's format isn't one Kleron reads.
 */
export interface CheckResult {
  command: string
  /** -1 when it timed out or couldn't start. */
  exitCode: number
  failures: string[]
  durationMs: number
  timedOut?: boolean
}

/** The access's checks on the phase branch's base, so a step is judged on what it broke. */
export interface CheckBaseline {
  takenAt: number
  sha: string
  results: CheckResult[]
}

/** A step's checks against the baseline: what each command added, clipped for the retry. */
export interface StepChecks {
  /** The step run they checked; absent on landing's checks after a base merge. */
  runId?: string
  takenAt: number
  /** The card branch's tip they ran on. */
  sha: string
  passed: boolean
  results: {
    command: string
    exitCode: number
    durationMs: number
    timedOut?: boolean
    /** Failures the baseline didn't have, clipped to about 8 KB. */
    newFailures: string[]
    /** How many more were clipped off. */
    omitted?: number
  }[]
}

/**
 * Why a chain step's run failed (spec-familiar-chains §4.7): the checks added
 * failures, the run stopped (`failed`, `interrupted`, `parked`), it called
 * `kleron_task_blocked`, it made no commits, it left uncommitted changes, its
 * branch can't be merged (gone, or behind the phase branch), or Kleron stopped
 * mid-step (`restart`: a clean tree retries, a dirty one parks, D20).
 */
export type ChainFailureKind =
  | 'checks'
  | 'run'
  | 'restart'
  | 'blocked'
  | 'no-commits'
  | 'uncommitted'
  | 'branch'

export interface ChainFailure {
  kind: ChainFailureKind
  /** What a retry and the inbox show: the new check failures, or the stop or block reason. Clipped. */
  output: string
}

/** A failed step's `ChainFailure.output` is clipped to this many characters. */
export const CHAIN_FAILURE_OUTPUT_MAX = 8_000

/**
 * What a chain coordinator turn was called for (spec-familiar-chains CH7,
 * §4.7): a step that failed with no retry left, or landing that hit a
 * conflict or a failed recheck.
 */
export interface ChainCoordinate {
  chainId: string
  cause: 'step' | 'landing'
  /** The failed step's card; set when `cause` is `step`. */
  taskId?: string
}

/** The one decision a coordinator turn makes, through its `kleron_familiar_chain_*` tool. */
export type ChainCoordinatorDecision =
  | { tool: 'retry'; taskId: string; guidance: string }
  | { tool: 'skip'; taskId: string; reason: string }
  | { tool: 'rescope'; taskId: string; note: string }
  | { tool: 'resolve' }
  | { tool: 'park'; reason: string }

/** One coordinator turn on a chain's view: the exception, the decision, and what came of it. */
export interface ChainCoordination extends Omit<ChainCoordinate, 'chainId'> {
  runId: string
  /** The failure it was called for, in one line. */
  failure: string
  startedAt: number
  /** Set when the turn calls its tool; the host applies it once the turn ends. */
  decision?: ChainCoordinatorDecision
  /** Set once the host applied the decision, or parked the chain without one. */
  endedAt?: number
  /** What came of it, in one line. */
  outcome?: string
}

/** One card a chain worked, across the runs it took. */
export interface ChainStep {
  taskId: string
  runIds: string[]
  outcome: 'pending' | 'merged' | 'failed' | 'skipped'
  /** The phase branch's tip after its fast-forward. */
  mergedSha?: string
  /** Why it failed or was skipped: "made no commits", "continued in chat". */
  reason?: string
  /** The host checks of its latest run (WS31-41); absent when the access has none. */
  checks?: StepChecks
  /** Set while it's failed: what went wrong with its latest run (CH7). */
  failure?: ChainFailure
  /** Fresh attempts it had after a failure, the automatic ones and yours. */
  retries?: number
  startedAt: number
  endedAt?: number
}

/**
 * Why landing parked (§4.6, §4.7): the base wouldn't merge into the phase
 * branch (`files` conflicted), the checks after that merge found new
 * failures, or the land run ended without a PR.
 */
export interface ChainLandingFailure {
  kind: 'conflict' | 'checks' | 'no-pr'
  /** What the inbox shows: the conflicted files, the new failures, or how the run ended. Clipped. */
  output: string
  files?: string[]
}

/** A chain's landing, from the base merge to the PR (spec-familiar-chains §4.6). */
export interface ChainLanding {
  /** The base branch's tip the phase branch now holds: merged in when it had moved. */
  baseSha: string
  /** The phase branch's tip the PR carries. */
  tip: string
  /** The checks re-run on `tip` after a base merge, against a fresh baseline on `baseSha`. */
  checks?: StepChecks
  /** The PR's title and body, built by the host with no model. */
  title: string
  body: string
  /** The one line the land run's approvals carry (`kleron_familiar_request`'s summary). */
  summary: string
  /** The land runs, oldest first: each approval resumes into a new one. */
  runIds: string[]
  failure?: ChainLandingFailure
  /** The PR, once the host has seen it open. */
  pr?: { number: number; url: string }
}

/** One landing of an ownership: a phase branch cut from the base, landed as one PR. */
export interface Chain {
  id: string
  ownershipId: string
  base: { branch: string; sha: string }
  /**
   * The base branch's tip when it moved past `base.sha` mid-chain. Steps
   * don't react to it; landing merges the base in (§4.6, open question 2).
   */
  drift?: { sha: string; seenAt: number }
  /** `familiar/<workstream lowercased>-<n>`, cut from `base.sha` when the chain starts. */
  phaseBranch: string
  baseline: CheckBaseline | null
  status: ChainStatus
  waitReason?: string
  steps: ChainStep[]
  /** Coordinator turns this chain has had (`familiar.chain.maxCoordinatorTurns` bounds them). */
  coordinatorTurns: number
  /** Its coordinator turns, oldest first (CH7): what each was called for and what it decided. */
  coordination?: ChainCoordination[]
  createdAt: number
  /** Set once the chain reaches landing; the base merge, the PR body and the land runs. */
  landing?: ChainLanding
  landedAt?: number
  /** Set while you have it paused: it finishes the step it's on, then waits. */
  pausedAt?: number
}

export interface FamiliarOwnershipQuery {
  accessId?: string
  status?: WorkstreamOwnership['status']
}

export interface FamiliarChainQuery {
  ownershipId?: string
  statuses?: ChainStatus[]
  limit?: number
}

/** A card in a chain's plan, named as the board has it. */
export interface ChainPlanCard {
  taskId: string
  /** Its workstream id (`WS31-46`), when it has one. */
  ref?: string
  title: string
}

/**
 * What a chain would work, from `chainSelect` on the board as it is now
 * (spec-familiar-chains §4.2, §4.8): Assign's preview, and the Chains
 * section's pending and human-only cards.
 */
export interface ChainPlan {
  /** The cards the chain takes, in order. */
  order: ChainPlanCard[]
  /** Matching cards it can't reach yet: they wait on a blocker outside the plan. */
  blocked: ChainPlanCard[]
  /** Open cards only you take: labelled `verification` or one of the access's human labels. */
  humanOnly: ChainPlanCard[]
  /** Why no card can start now, when none can. */
  waitReason?: string
}

/** Plan an ownership's chain, or the Assign form's choices before there is one. */
export type ChainPlanQuery =
  | { ownershipId: string }
  | Pick<WorkstreamOwnershipInput, 'accessId' | 'workstream' | 'filter'>

/** Spend and quota draw for one project access (or directive, or host key) on one local day. */
export interface LedgerEntry {
  accessId: string
  /** Local day, `YYYY-MM-DD`. */
  day: string
  runs: number
  spendUsd: number
  /** Subscription quota drawn, per brand, in the brand's own unit. */
  quotaDraw: Partial<Record<AgentBrand, number>>
}

/** The rendered daily digest across all project accesses (D17). */
export interface FamiliarBrief {
  /** Local day, `YYYY-MM-DD`. */
  day: string
  /**
   * The account in prose (WS31-70): a model's, or template sentences when no
   * model wrote one. Empty on a brief written before it, whose `markdown` is
   * the whole page.
   */
  narrative: string
  /** The Details: one deterministic section per access and contributor. */
  markdown: string
  sources: unknown[]
  createdAt: number
}

/**
 * What a brief was built from (`FamiliarBrief.sources`): the window it covers,
 * the accesses and runs it reports, the contributors that added a section, and
 * the narrative call, when a model wrote it.
 */
export type BriefSource =
  | { kind: 'window'; since: number; until: number; trigger: 'schedule' | 'manual' }
  | { kind: 'access'; id: string }
  | { kind: 'run'; id: string; state: RunState }
  | { kind: 'contributor'; id: string }
  | { kind: 'summary'; model: string; costUsd: number | null }

/** When a brief's window starts, from its `window` source; null when it has none. */
export function briefSince(brief: Pick<FamiliarBrief, 'sources'>): number | null {
  const window = (brief.sources as BriefSource[]).find((s) => s?.kind === 'window')
  return window?.kind === 'window' ? window.since : null
}

/** The weekday names `familiar.brief.weekdays` holds, indexed by `Weekday`. */
export const BRIEF_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

export type BriefWeekday = (typeof BRIEF_WEEKDAYS)[number]

/** Where an exported brief landed (D17): an artifact in the project you picked. */
export interface BriefExportResult {
  projectRoot: string
  id: string
  version: number
  title: string
  /** False when the same brief was already the artifact's latest version. */
  changed: boolean
}

// ── Inbox (§5.8, §8) ─────────────────────────────────────────────────────────

export type InboxAction =
  | 'approve'
  | 'deny'
  | 'resume'
  | 'discard'
  | 'continue'
  | 'open'
  | 'run-now'
  | 'skip'
  | 'retry'
  /** A chain step Kleron stopped with uncommitted changes: reset them, then retry. */
  | 'discard-retry'
  | 'skip-card'
  | 'stop-chain'
  | 'mark-done'

/**
 * Missed scheduled slots a source with `offerCatchUp` asks about instead of
 * running them (§13 Q2): one per source, however many slots it missed.
 */
export interface CatchUpOffer {
  sourceId: string
  /** The source's label when it was offered ("Stale branches · kleron"). */
  label: string
  /** The latest slot it missed. */
  slotAt: number
  offeredAt: number
}

/**
 * One thing waiting for you. Derived from the store, not stored: pending
 * approvals, runs that stopped short (`interrupted`, `parked`), chains parked
 * on a failed step, catch-up offers, and today's brief.
 */
export type InboxItem =
  | { kind: 'approval'; id: string; createdAt: number; approval: Approval; actions: InboxAction[] }
  | { kind: 'run'; id: string; createdAt: number; run: Run; actions: InboxAction[] }
  | {
      kind: 'chain'
      id: string
      createdAt: number
      chain: Chain
      /** The failed step it parked on; its run is this item's, not a `run` item of its own. */
      step: ChainStep
      /** The step's latest run, which Continue in chat takes over. */
      run: Run
      /** The step's card as the board has it now; null when it's gone. */
      card: { ref: string; title: string } | null
      /** Cards left in the chain that depend on it; Skip card waits until there are none. */
      dependents: string[]
      actions: InboxAction[]
    }
  | {
      /**
       * A chain's landing that needs you (§4.6): parked on a conflict, new
       * check failures or a land run with no PR (Retry, Stop chain), or landed,
       * with its cards to mark Done and the next-landing gate in `chain.waitReason`.
       * The kind keeps its legacy name: stored card ids are `episode:<chainId>`.
       * The UI names the landing by `chain.phaseBranch`.
       */
      kind: 'episode'
      id: string
      createdAt: number
      chain: Chain
      /** The ownership's project, whose board the landing's cards are on. */
      projectRoot: string
      /** Merged cards the board doesn't have Done yet, for Mark landed cards Done. */
      cards: { taskId: string; ref: string; title: string }[]
      actions: InboxAction[]
    }
  | { kind: 'catch-up'; id: string; createdAt: number; offer: CatchUpOffer; actions: InboxAction[] }
  | { kind: 'brief'; id: string; createdAt: number; brief: FamiliarBrief; actions: InboxAction[] }

// ── Summary feed cards (spec-familiar-summary S4, S5, S7, §4.3, §5) ──────────

/**
 * `run`: one living card per run (S5). `action`: something waiting on you, an
 * approval nested under its run card, a catch-up offer or a chain's landing.
 * `digest`: the brief, pinned until read (S7). `request`: one owner ask as a
 * thread you can reply to (spec-familiar-sidekick SK2–SK4), the runs it
 * started nested under it; `steer` is the kind's legacy name, which migration
 * 019 renamed. `proposal` comes from a supervisor turn (S11). `chain`: one
 * living card per chain landing (spec-familiar-chains §4.8), its step runs
 * nested under it.
 */
export type FamiliarCardKind =
  | 'run'
  | 'action'
  | 'digest'
  | 'request'
  | 'steer'
  | 'proposal'
  | 'chain'

/**
 * Who wrote an update: the run's agent, the host from what it knows, a
 * supervisor turn, or the owner (a request's ask and replies).
 */
export type FamiliarCardAuthor = 'agent' | 'host' | 'supervisor' | 'owner'

export interface FamiliarCardUpdate {
  at: number
  author: FamiliarCardAuthor
  headline: string
  /** Short markdown. */
  body?: string
  /** What happens next, or what it needs from you. */
  next?: string
  /** A supervisor's update: each tool action it took, in order. */
  actions?: SupervisorAction[]
  /** A host update a model wrote from the run's events (S6), so the feed can say so. */
  summarized?: HostSummaryMark
  /** A chain card's event (`merged:<taskId>`, …), so re-deriving its history adds each once. */
  key?: string
  /**
   * What the update carries besides words (spec-familiar-sidekick SK9, §4.7):
   * what the run's session made, collected by the host, and the links and
   * images its agent reported.
   */
  attachments?: FamiliarAttachment[]
}

/**
 * One thing on a card (spec-familiar-sidekick §5). Images live as local
 * copies under `userData/familiar/media/<cardId>/`, never as data in the
 * card's JSON. `path` on an artifact is its version file, for dragging it into
 * a chat.
 */
export type FamiliarAttachment =
  | {
      kind: 'artifact'
      artifactId: string
      artifactType: ArtifactType
      title: string
      version: number
      path?: string
    }
  | { kind: 'image'; path: string; caption?: string; sourceUrl?: string }
  | { kind: 'link'; url: string; title?: string; note?: string; thumbPath?: string }
  | { kind: 'file'; path: string; title?: string }
  | { kind: 'card'; taskId: string; title: string }
  | { kind: 'doc'; name: string; title: string }
  | { kind: 'video'; url?: string; path?: string; title?: string; thumbPath?: string }

/** What makes two attachments the same thing: an artifact's version, a card, a URL, a file. */
export function attachmentKey(a: FamiliarAttachment): string {
  switch (a.kind) {
    case 'artifact':
      return `artifact:${a.artifactId}:${a.version}`
    case 'image':
    case 'file':
      return `${a.kind}:${a.path}`
    case 'link':
      return `link:${a.url}`
    case 'card':
      return `card:${a.taskId}`
    case 'doc':
      return `doc:${a.name}`
    case 'video':
      return `video:${a.url ?? a.path ?? ''}`
  }
}

/** Attachments with each thing once, first first. */
export function uniqueAttachments(list: readonly FamiliarAttachment[]): FamiliarAttachment[] {
  const seen = new Set<string>()
  return list.filter((a) => {
    const key = attachmentKey(a)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Everything a card's updates carry, each thing once, oldest first. */
export function cardAttachments(card: Pick<FamiliarCard, 'updates'>): FamiliarAttachment[] {
  return uniqueAttachments(card.updates.flatMap((u) => u.attachments ?? []))
}

/**
 * A link's preview, fetched by the host while `familiar.linkPreviews.enabled`
 * is on (SK9, §4.7). The title is the page's own text: untrusted, shown on the
 * card and never put into a prompt or a dragged context card (D19).
 */
export interface LinkPreview {
  title?: string
  /** The page's `og:image`, copied under `userData/familiar/media/`. */
  thumbPath?: string
}

/** Hosts whose pages are a video: shown as a video row that opens out, never embedded (OQ2). */
const WEB_VIDEO_HOSTS = [
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'loom.com',
  'dailymotion.com',
  'twitch.tv',
  'tiktok.com'
]

/** The YouTube video id in a watch, short, shorts or embed link. */
function youTubeId(url: URL): string | null {
  const host = url.hostname.replace(/^(www|m)\./, '')
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1).split('/')[0]
      : host === 'youtube.com'
        ? (url.searchParams.get('v') ??
          url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/)?.[1] ??
          null)
        : null
  return id && /^[\w-]{6,20}$/.test(id) ? id : null
}

/**
 * Whether `url` is a web video (YouTube, Vimeo and the like), and the
 * thumbnail it has without reading the page (YouTube's). Null for any other link.
 */
export function webVideoOf(url: string): { thumbUrl?: string } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase()
  if (!WEB_VIDEO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null
  const id = youTubeId(parsed)
  return id ? { thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } : {}
}

/** Which model summarized a run, and the last run event it read. */
export interface HostSummaryMark {
  model: string
  /** The highest run event `rev` the summary saw: a new one makes it stale. */
  throughRev: number
}

/** One thing a supervisor turn did, for its steer card ("Familiar did…"). */
export interface SupervisorAction {
  /** The tool, without its `kleron_familiar_` prefix: `steer`, `run_control`, … */
  tool: string
  /** The run it touched; a steer that resumed one names the new run. */
  runId?: string
  /** One line: what it did. */
  summary: string
}

/**
 * A persistent edit steering proposed (S11). `tighten` applies at once;
 * `loosen` (instruction edits included) waits for Approve, and expires after
 * `familiar.approvalExpiryHours` like an approval.
 */
export interface FamiliarProposal {
  /** A directive (by its id, or its access's for the default) or a policy (by access id), or an upkeep job by its id. */
  target: { kind: ProposalTargetKind; id: string }
  /** The touched fields as they were. */
  before: ProposalSide
  /** The same fields as the proposal sets them. */
  after: ProposalSide
  effect: 'tighten' | 'loosen'
  status: 'pending' | 'applied' | 'rejected' | 'expired'
}

export type ProposalTargetKind = 'directive' | 'upkeep' | 'policy'

/**
 * One side of a proposal: only the fields it changes. A directive's
 * `instructions` (its brief), caps and status; an upkeep job's `enabled`,
 * `removed` and cadence; a policy's effective tiers per class.
 */
export interface ProposalSide {
  instructions?: string
  dailyCapUsd?: number
  runsPerDay?: number
  runTimeoutMinutes?: number
  status?: 'active' | 'paused'
  enabled?: boolean
  removed?: boolean
  weekdays?: Weekday[]
  times?: string[]
  tiers?: Partial<Record<ActionClass, PolicyTier>>
  /** A policy's trust per MCP server; `none` is untrusted. */
  trust?: Record<string, McpTrustLevel | 'none'>
  /** A directive's new recurring request (P4), on `after` only: Approve adds it to the schedule. */
  job?: RequestJob
  /** The zone `job`'s times are in; a directive with no schedule yet gets one in it. */
  zone?: string
  /** A chat agent's one-off request for later (P4), on `after` only: Approve schedules it. */
  deferred?: ProposedDeferred
}

/** A deferred request a chat agent asked for, waiting on a proposal card (P4, §4.2 "From chat"). */
export interface ProposedDeferred {
  text: string
  /** When it starts, epoch ms. */
  at: number
  /** The zone the agent gave the time in, for the card's words. */
  zone: string
  pins: RequestContextPin[]
  /** The chat that asked, so kleron_familiar_result can read the request once it exists. */
  conversationId: string
}

/**
 * One run's overrides from a steering card; they never outlive the run. The
 * run's prompt reads `instructions` ahead of the directive's brief; `capUsd`
 * replaces the access's daily $ cap for it, `timeoutMinutes` its wall-clock
 * limit, and `agentId` its agent from its next start.
 */
export interface RunOverrides {
  instructions?: string
  capUsd?: number
  timeoutMinutes?: number
  agentId?: string
  setByCardId: string
}

/**
 * One card in the Summary feed, as stored (`familiar_cards`). Host-derived
 * cards have stable ids that match the inbox's: `run:<runId>`,
 * `approval:<approvalId>`, `catch-up:<sourceId>`, `episode:<chainId>`,
 * `chain:<chainId>`, `brief:<day>`, so a `FamiliarNotice.itemId` names its card.
 */
export interface FamiliarCard {
  id: string
  kind: FamiliarCardKind
  runId: string | null
  accessId: string | null
  /** Kind `action` on an approval: the approval it decides. */
  approvalId?: string
  /** Kind `proposal`. */
  proposal?: FamiliarProposal
  /** Kind `request`: where it came from, how it was filed, and its pins. */
  request?: RequestCardFields
  /** Newest last; the card shows the latest. */
  updates: FamiliarCardUpdate[]
  readAt: number | null
  createdAt: number
  updatedAt: number
}

/** A card as the feed lists it: the stored card plus what's live about it now. */
export interface FamiliarFeedCard extends FamiliarCard {
  /** Today's unread digest: shown above everything else until marked read. */
  pinned: boolean
  /** The inbox item it stands for, whose `actions` the card offers; null once nothing waits on it. */
  item: InboxItem | null
  /** The run it belongs to, for its state and cost; null on cards with no run. */
  run: Run | null
  /** Kind `request`: no run it started has begun yet, so it can be re-filed (§4.4). */
  refilable?: boolean
  /** Kind `request`, state `scheduled` (P3): when its deferred first turn starts; unset once it has. */
  scheduledAt?: number
  /** Kind `chain`: the landing as it is now, and its progress through the plan. */
  chain: FeedChain | null
}

/** A chain card's landing: the chain, and how far through its cards it is. */
export interface FeedChain {
  chain: Chain
  /** The ownership's workstream tag (`WS31`). */
  workstream: string
  /** The ownership's cap on paid spend per landing, when it has one. */
  capUsd?: number
  /** Steps merged so far. */
  merged: number
  /** Cards the landing takes: its steps, merged or not, and the plan's cards still to come. */
  total: number
  /** The step being worked or parked on, as the board names it. */
  current: ChainPlanCard | null
}

/** The id of a run's living card. */
export function runCardId(runId: string): string {
  return `run:${runId}`
}

/** The id of a request's card, which is also the request's id (`Run.requestId`). */
export function requestCardId(id: string): string {
  return `request:${id}`
}

/** The id of a chain landing's living card; the inbox's parked-chain item has the same one. */
export function chainCardId(chainId: string): string {
  return `chain:${chainId}`
}

// ── IPC (§5.1) ───────────────────────────────────────────────────────────────

/** What the host reports about itself. */
export interface FamiliarStatus {
  /** `familiar.enabled`. */
  enabled: boolean
  /** The host is up (enabled, and its store opened). */
  running: boolean
  name: string
  role: string
  /** The saved look; null is the default look (and what a cold start with Familiar off shows). */
  avatar: FamiliarAvatar | null
  activeRuns: number
  pendingApprovals: number
  /** The soonest scheduled slot across every source, for the tray's "Next run". */
  nextScheduled: FamiliarNextRun | null
  /** The soonest slot per project access, keyed by access id; accesses with none are absent. */
  nextByAccess: Record<string, FamiliarNextRun>
  /** Why the host failed to start, when enabled but not running. */
  error: string | null
}

/** A schedule source's next slot. */
export interface FamiliarNextRun {
  at: number
  label: string
}

/** What a schedule source is (spec-familiar-p3 §4.3). */
export type FamiliarScheduleKind = 'brief' | 'catalog' | 'upkeep' | 'request' | 'deferred'

/** Who a source belongs to: the host's own (brief, catalog), or a directive's. */
export type FamiliarScheduleOwner =
  | { kind: 'host' }
  | {
      kind: 'directive'
      accessId: string
      directiveId: string
      /** The job on the directive's schedule; unset for a deferred request. */
      jobId?: string
      /** A deferred request's card. */
      requestId?: string
    }

/** One row of the Schedules list (`familiar:schedules`, P5, §4.3). */
export interface FamiliarSchedule {
  sourceId: string
  label: string
  kind: FamiliarScheduleKind
  owner: FamiliarScheduleOwner
  /** The next slot it would fire at, paused or not; null when it has none. */
  nextAt: number | null
  lastFiredAt: number | null
  /** The newest request a fire opened. */
  lastRequestId: string | null
  /** Paused from this list: no slot fires until Resume. */
  paused: boolean
  /** False while its setting, job, directive or access is off, apart from `paused`. */
  active: boolean
}

/** Whether Kleron starts at login, as the OS has it (D10). */
export interface FamiliarLoginItem {
  enabled: boolean
  /** Linux: the compositor line for sessions that ignore XDG autostart. */
  hint: string | null
  /** Why the last change to the login item failed. */
  error: string | null
}

export interface FamiliarRunQuery {
  accessId?: string
  /** The runs of one request card: its supervisor turns and what they started. */
  requestId?: string
  states?: RunState[]
  limit?: number
}

/** Which read a `changed` broadcast invalidates. */
export type FamiliarTopic =
  | 'status'
  | 'accesses'
  | 'runs'
  | 'inbox'
  | 'briefs'
  | 'chains'
  | 'cards'
  | 'schedules'
  /** The chat app's pairing (spec-familiar-connectors §3.5). */
  | 'connector'

/**
 * A stale read, or new lines on one run's timeline (`events`, carrying its
 * newest seq). Main coalesces `events` per run to about four a second (S2).
 */
export type FamiliarChange =
  | { topic: FamiliarTopic }
  | { topic: 'events'; runId: string; seq: number }

/** Read a run's timeline from scratch, or only rows written (`rev`) after `afterSeq`. */
export interface RunEventQuery {
  afterSeq?: number
}

/**
 * Something worth telling you about (D21, §5.8). `approval` and `blocked` raise
 * a toast while the window is visible, and an OS notification plus the tray
 * badge while it's hidden. `report` (an `auto + report` action) only updates
 * the badge.
 */
export interface FamiliarNotice {
  kind: 'approval' | 'blocked' | 'report'
  title: string
  body: string
  /**
   * The row it points at: `approval:<id>`, `run:<id>`, a request's card id
   * (`request:<id>`, a finished request), `chain:<id>` or `episode:<chainId>`
   * (a parked chain), or `brief:<day>`. Each names its row, so the connector
   * hub reads the approval, run, card or chain from the store by it.
   */
  itemId?: string
  /** A `report` that still toasts while the window is visible ("brief ready"). */
  toast?: boolean
  /**
   * The away event it is (spec-familiar-p3 §4.5); unset never leaves the
   * desktop. Producers set it; the host drops it when the access's `channels`
   * leave out `push`.
   */
  push?: FamiliarPushEvent
  /**
   * The same event, for the chat app (spec-familiar-connectors C11). Only the
   * host sets it, from `push`, when the access's `channels` include `connector`.
   */
  connector?: FamiliarPushEvent
  /** The project access it's about: its `channels` decide whether it goes to push or the chat app. */
  accessId?: string
  /** What waits on you as it's raised, for the count line; the host sets it. */
  waiting?: { approvals: number; parked: number }
}

/**
 * What reaches your phone through the push relay or the chat app, each with
 * its own switch per channel (spec-familiar-p3 P9, spec-familiar-connectors §5).
 */
export const FAMILIAR_PUSH_EVENTS = ['approval', 'parked', 'finished', 'brief'] as const

export type FamiliarPushEvent = (typeof FAMILIAR_PUSH_EVENTS)[number]

/** A `/pair` code waiting to be typed in the chat app (spec-familiar-connectors §3.5). */
export interface ConnectorPairCode {
  code: string
  expiresAt: number
}

/** Settings → Familiar → Chat app: the connection, the bot and the pairing (spec-familiar-connectors §5). */
export interface FamiliarConnectorStatus {
  provider: 'discord' | 'telegram'
  state: 'off' | 'connecting' | 'connected' | 'error'
  /** Why it's in `error`. */
  message?: string
  /** The bot the saved token belongs to; null without a token, or when it was refused. */
  bot: { name: string; inviteUrl: string } | null
  /** Why the token couldn't be checked. */
  tokenError?: string
  paired: { guildId?: string; channelId: string; pairedAt: number } | null
  pending: ConnectorPairCode | null
}

/** IPC channel names shared by main handlers, preload, and the renderer. */
export const FAMILIAR_IPC = {
  /** invoke() → FamiliarStatus. */
  status: 'familiar:status',
  /** invoke(query?: FamiliarRunQuery) → Run[], newest first. */
  runs: 'familiar:runs',
  /** invoke() → InboxItem[], newest first. */
  inbox: 'familiar:inbox',
  /** invoke(approvalId) → Approval: approve it and hand its one-shot grant to the run. */
  approve: 'familiar:approve',
  /** invoke(approvalId) → Approval. */
  deny: 'familiar:deny',
  /** invoke(runId) → RunEvent[], oldest first: the run's compact event timeline. */
  runEvents: 'familiar:runEvents',
  /** invoke(runId) → Run: queue a `resume` run for a stopped run (the inbox's Resume). */
  resume: 'familiar:resume',
  /** invoke(runId) → void: throw away a stopped run's branch (the inbox's Discard). */
  discard: 'familiar:discard',
  /**
   * invoke(runId, text, opts?: { interrupt?, cardId? }) → RunSteerResult: give
   * a live, queued or stopped run an owner instruction (spec-familiar-summary §4.5).
   */
  steer: 'familiar:runs:steer',
  /**
   * invoke(input: SuperviseInput) → Run: queue a supervisor turn on the owner's
   * prompt (Tell Familiar…, spec-familiar-summary S9). Its steer card reports.
   */
  supervise: 'familiar:supervise',
  /**
   * invoke(cardId, text) → Run: reply on a request card (SK4). It queues the
   * request's next supervisor turn, which resumes the last turn's session.
   */
  replyToRequest: 'familiar:requests:reply',
  /**
   * invoke(cardId, directiveId) → RequestFiling: file a request under another
   * live directive of its access, while no run it started has begun (§4.4).
   */
  refileRequest: 'familiar:requests:refile',
  /**
   * invoke(path) → string: a data URI of a card's image, read from
   * `userData/familiar/media/` (SK9); a path outside it is refused.
   */
  media: 'familiar:media',
  /**
   * invoke(url) → LinkPreview | null: a link's title and thumbnail, fetched
   * once per URL; null while `familiar.linkPreviews.enabled` is off or the
   * fetch failed (SK9).
   */
  linkPreview: 'familiar:link-preview',
  /** invoke() → ProjectAccess[], oldest first: each project's ceiling, and the personal one. */
  accesses: 'familiar:accesses',
  /** invoke(input: ProjectAccessInput) → ProjectAccess: create a draft access, or edit one. */
  saveAccess: 'familiar:accesses:save',
  /** invoke(accessId) → ProjectAccess: approve a draft access, making it active. */
  approveAccess: 'familiar:accesses:approve',
  /** invoke(accessIds?: string[]) → ProjectAccess[]: pause these active accesses, or all of them. */
  pauseAccesses: 'familiar:accesses:pause',
  /** invoke(accessIds?: string[]) → ProjectAccess[]: resume these paused accesses, or all of them. */
  resumeAccesses: 'familiar:accesses:resume',
  /** invoke() → Directive[]: every access's directives, each default first. */
  directives: 'familiar:directives',
  /** invoke(input: DirectiveInput) → Directive: create or edit one (SK6 decides if it waits for Approve). */
  saveDirective: 'familiar:directives:save',
  /** invoke(directiveId) → Directive: approve a draft's schedule or agent swap, making it live. */
  approveDirective: 'familiar:directives:approve',
  /** invoke(directiveId) → Directive: make a live directive its access's default. */
  setDefaultDirective: 'familiar:directives:setDefault',
  /** invoke(directiveId) → Directive: delete it; the default, or one still working, can't go. */
  deleteDirective: 'familiar:directives:delete',
  /** invoke(runId) → RunWorkspace: the run's branch, changed files, worktree state and PR. */
  runWorkspace: 'familiar:runWorkspace',
  /** invoke(runId) → RunFileDiff[]: each changed file's base and branch content. */
  runDiff: 'familiar:runDiff',
  /** invoke(runId) → void: switch the project's main checkout to the run's branch. */
  checkoutRunBranch: 'familiar:checkoutRunBranch',
  /**
   * invoke(runId, conversationId) → ContinueInChatPlan: hand a stopped run to a
   * new chat (Q6). Checks its branch out in the Familiar worktree, binds the card
   * to the chat, and expires the run's pending approvals.
   */
  continueInChat: 'familiar:continueInChat',
  /** invoke(taskId) → Run: bind an open-project card to Familiar and queue its goal run (Q5). */
  assign: 'familiar:assign',
  /** invoke(taskId) → void: withdraw its queued runs and drop the binding. */
  unassign: 'familiar:unassign',
  /** invoke() → FamiliarLoginItem. */
  loginItem: 'familiar:loginItem',
  /** invoke() → void: send a test push with the saved server and topic; throws why it failed. */
  /** invoke() → FamiliarConnectorStatus: the chat app's connection, bot and pairing. */
  connectorStatus: 'familiar:connectorStatus',
  /** invoke() → ConnectorPairCode: register `/pair` and mint a code; throws why it can't. */
  connectorPair: 'familiar:connectorPair',
  /** invoke() → void: clear the pairing and the registered commands. */
  connectorUnpair: 'familiar:connectorUnpair',
  /** invoke() → void: post a test message with no-op Approve and Deny; throws why it can't. */
  connectorTest: 'familiar:connectorTest',
  /** invoke(sourceId) → void: run a catch-up offer now (the inbox's Run now). */
  catchUpRun: 'familiar:catchUpRun',
  /** invoke(sourceId) → void: drop a catch-up offer (the inbox's Skip). */
  catchUpSkip: 'familiar:catchUpSkip',
  /** invoke() → FamiliarSchedule[]: every schedule source, soonest first (spec-familiar-p3 §4.3). */
  schedules: 'familiar:schedules',
  /** invoke(sourceId) → void: stop a source firing until Resume; the slots it misses are skipped. */
  schedulePause: 'familiar:schedulePause',
  /** invoke(sourceId) → void: let a paused source fire again from its next slot. */
  scheduleResume: 'familiar:scheduleResume',
  /** invoke(sourceId) → void: fire a source now, outside its cadence. */
  scheduleRunNow: 'familiar:scheduleRunNow',
  /** invoke(sourceId) → void: remove a recurring request job, or cancel a deferred request. */
  scheduleDelete: 'familiar:scheduleDelete',
  /** invoke(requestId, at: number) → void: move a deferred request's start. */
  scheduleMove: 'familiar:scheduleMove',
  /** invoke(avatar: FamiliarAvatar | null) → FamiliarAvatar | null: save the look (null resets it). */
  saveAvatar: 'familiar:saveAvatar',
  /** invoke(limit?: number) → FamiliarBrief[], newest day first: the Brief tab's history. */
  briefs: 'familiar:briefs',
  /** invoke() → FamiliarBrief: write today's brief now (the palette's Generate brief now). */
  generateBrief: 'familiar:generateBrief',
  /** invoke(day, projectRoot) → BriefExportResult: write a brief as a markdown artifact (D17). */
  exportBrief: 'familiar:exportBrief',
  /** invoke() → CatalogRefreshSummary: re-read Kleron's model catalogs now (WS31-22). */
  refreshCatalog: 'familiar:refreshCatalog',
  /** invoke() → UpkeepTemplateInfo[]: the templates the directive form's Upkeep step offers. */
  upkeepTemplates: 'familiar:upkeepTemplates',
  /** invoke(query?: FamiliarOwnershipQuery) → WorkstreamOwnership[], newest first. */
  ownerships: 'familiar:ownerships:list',
  /** invoke(input: WorkstreamOwnershipInput) → WorkstreamOwnership: hand a workstream to Familiar. */
  ownWorkstream: 'familiar:ownerships:own',
  /** invoke(ownershipId) → WorkstreamOwnership: release it; a running chain stops at its next step. */
  releaseWorkstream: 'familiar:ownerships:release',
  /** invoke(query?: FamiliarChainQuery) → Chain[], newest first. */
  chains: 'familiar:chains:list',
  /** invoke(chainId) → Chain: pause it; the step it's on finishes, then it waits. */
  pauseChain: 'familiar:chains:pause',
  /** invoke(chainId) → Chain: resume a paused chain, which picks its next card. */
  resumeChain: 'familiar:chains:resume',
  /** invoke(chainId) → Chain: end the chain, keeping its phase branch. */
  stopChain: 'familiar:chains:stop',
  /**
   * invoke(chainId, note?, discardChanges?) → Run: one more attempt at the step a chain parked
   * on, with your note; `discardChanges` first resets what a restart left uncommitted (D20).
   */
  retryChainStep: 'familiar:chains:retry',
  /** invoke(chainId) → Chain: land a chain that parked while landing again, from the base merge. */
  retryLanding: 'familiar:chains:retryLanding',
  /** invoke(chainId) → Chain: skip the step a chain parked on; refused while a chain card depends on it. */
  skipChainStep: 'familiar:chains:skip',
  /** invoke(query: ChainPlanQuery) → ChainPlan: the cards a chain would work, in order. */
  planChain: 'familiar:chains:plan',
  /** invoke(limit?: number) → FamiliarFeedCard[]: the Summary feed, pinned first, then newest. */
  cards: 'familiar:cards:list',
  /** invoke(cardId) → FamiliarCard | null: mark a card read, which unpins a digest. */
  markCardRead: 'familiar:cards:markRead',
  /**
   * invoke(cardId, decision: 'approve' | 'reject') → FamiliarCard: decide a
   * pending proposal card; Approve applies it (spec-familiar-summary S11).
   */
  decideProposal: 'familiar:proposals:decide',
  /**
   * invoke(requestId) → FamiliarCard: cancel a scheduled (deferred) request
   * before it starts (spec-familiar-p3 §4.2).
   */
  cancelScheduled: 'familiar:requests:cancel-scheduled',
  /**
   * invoke(approvalId, level: McpTrustLevel) → FamiliarCard: file a pending
   * policy proposal trusting the MCP server an `unknown` approval's tool is on.
   */
  trustMcp: 'familiar:approvals:trustMcp',
  /**
   * invoke(projectRoot: string | null, accessId?) → string[]: MCP server names
   * Kleron knows for a project, for the trusted servers picker.
   */
  mcpServers: 'familiar:mcpServers',
  /** main → renderer push of one FamiliarChange. */
  changed: 'familiar:changed',
  /** main → renderer push of one FamiliarNotice, toasted while the window is visible. */
  notice: 'familiar:notice'
} as const
