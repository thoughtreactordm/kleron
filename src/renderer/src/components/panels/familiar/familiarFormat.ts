// ---------------------------------------------------------------------------
// Presentation helpers for the FamiliarPanel (spec-familiar §5.10, §6, §7):
// labels and badge colours for tiers, action classes, triggers, access and
// chain states, and a one-line reading of a stored run event. Pure, so the
// copy lives in one place and the tabs stay templates.
// ---------------------------------------------------------------------------

import {
  claudeBillingOf,
  chainRunIds,
  isSupervisorRun,
  type ActionClass,
  type Chain,
  type ChainFailureKind,
  type ChainStatus,
  type ClaudeBilling,
  type EventSourceId,
  type FamiliarCard,
  type FamiliarScheduleKind,
  type GitGrantAction,
  type GrantSpec,
  type McpTrustLevel,
  type AccessAllowance,
  type Run,
  type RunBilling,
  type DirectiveSchedule,
  type DirectiveStatus,
  type AccessStatus,
  type PolicyTier,
  type RunActivityEvent,
  type RunTrigger
} from '@shared/familiar/types'
import type { InjectionKey } from 'vue'
import type { ChatMessagePart } from '@renderer/types'

export type BadgeColor = 'neutral' | 'primary' | 'success' | 'info' | 'warning' | 'error'

/** A reply to Familiar's ask, in a message's embed. Colour and variant say which reply it is. */
export const REPLY_BUTTON = { size: 'sm' } as const

/** One label / value row of a Details panel (FamiliarFacts). Mono for branches, paths and refs. */
export interface FamiliarFact {
  label: string
  value: string
  mono?: boolean
}

/** A disclosure's link button: its chevron turns as the content opens. */
export const COLLAPSE_BUTTON_UI = {
  trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
} as const

/**
 * A narrow host (the Hub's right column) provides `true`: messages wear a
 * small face in a slim gutter instead of the panel's 72px one.
 */
export const FAMILIAR_COMPACT: InjectionKey<boolean> = Symbol('familiarCompact')

/**
 * What you asked on a request card, in full: its first owner update, or on a
 * card from before requests (a host line, "You told …") the turn's own text.
 * A request Kleron opened (a schedule, spec-familiar-p3 P1) starts with its
 * own line instead.
 */
export function requestAskText(card: FamiliarCard & { run?: Run | null }): string {
  const first = card.updates[0]
  if (!first) return ''
  if (first.author === 'owner') return first.body ?? first.headline
  if (card.request?.origin) return first.headline
  return card.run?.recovery?.supervise?.text ?? first.headline
}

/**
 * A request's thread as plain markdown, oldest first: who said what, what each
 * turn did, and what it was pinned to. Continue in chat pins it to the chat.
 */
export function requestTranscript(
  card: FamiliarCard & { run?: Run | null },
  name: string,
  runs: string[] = []
): string {
  const pins = card.request?.pins ?? []
  const lines = card.updates.map((u, index) => {
    if (index === 0 && card.request?.origin) {
      return `**Kleron:** ${[u.headline, u.body].filter(Boolean).join('\n\n')}`
    }
    if (index === 0) {
      const who = card.request?.source === 'chat' ? 'Handed over from a chat' : 'You'
      return `**${who}:** ${requestAskText(card)}`
    }
    if (u.author === 'owner') return `**You:** ${u.body ?? u.headline}`
    const who = u.author === 'host' ? 'Kleron' : name
    const did = (u.actions ?? []).map(
      (a) => `\n- ${a.summary}${a.runId ? ` (run ${a.runId})` : ''}`
    )
    return `**${who}:** ${u.body ?? u.headline}${did.join('')}`
  })
  return [
    ...(pins.length ? [`Pinned to: ${pins.map((p) => p.label).join(', ')}`] : []),
    ...lines,
    ...(runs.length ? [`Runs it started:\n${runs.map((r) => `- ${r}`).join('\n')}`] : [])
  ].join('\n\n')
}

/** Short markdown as one plain line, for a feed message's preview. */
export function plainPreview(markdown: string | undefined): string {
  if (!markdown) return ''
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export const TIER_META: Readonly<
  Record<PolicyTier, { label: string; color: BadgeColor; description: string }>
> = {
  auto: { label: 'Auto', color: 'success', description: 'Do it.' },
  'auto-report': {
    label: 'Auto + report',
    color: 'info',
    description: 'Do it and add an inbox notice.'
  },
  ask: { label: 'Ask', color: 'warning', description: 'Deny it for now and queue an approval.' },
  never: { label: 'Never', color: 'error', description: 'Deny it.' }
}

export const TIERS = Object.keys(TIER_META) as PolicyTier[]

/** The §6 table's rows: what each class covers. */
export const ACTION_CLASS_META: Readonly<Record<ActionClass, { label: string; examples: string }>> =
  {
    read: {
      label: 'Read',
      examples: 'Files, git log and diff, tickets, PRs, connector reads, MCP read verbs'
    },
    'worktree-write': {
      label: 'Worktree write',
      examples: 'Edit and commit in the Familiar worktree'
    },
    'run-checks': {
      label: 'Run checks',
      examples: 'Allowlisted tests, lint, typecheck and builds in the worktree'
    },
    'shell-other': { label: 'Other shell', examples: 'Any shell command not on the allowlist' },
    'pm-write': {
      label: 'PM write',
      examples: 'Triage cards, assign cards to Familiar, update wiki docs, write artifacts'
    },
    'start-run': {
      label: 'Start run',
      examples: 'A Tell Familiar… turn starts a one-off run for a request'
    },
    draft: { label: 'Draft', examples: 'Email drafts, proposed calendar events' },
    push: { label: 'Push', examples: 'Push a branch, under a one-shot grant' },
    'open-pr': { label: 'Open PR', examples: 'Open a PR, under a one-shot grant' },
    comment: { label: 'Comment', examples: 'Comment on a PR or ticket' },
    merge: { label: 'Merge', examples: 'Merge, or touch the main checkout' },
    send: {
      label: 'Send',
      examples: 'Send email, create or accept calendar events, write to Notion'
    },
    'spend-over': {
      label: 'Spend over',
      examples: 'Paid HTTP above the daily cap, subscription use above the reserve'
    },
    'card-done': { label: 'Card done', examples: 'Mark a card Done' },
    config: { label: 'Config', examples: 'Change settings, raise a permission mode, read secrets' },
    money: { label: 'Money', examples: 'Payments, purchases, transfers' },
    'mcp-trusted': {
      label: 'Trusted MCP',
      examples: 'Any tool on an MCP server trusted for all tools'
    },
    unknown: { label: 'Unknown tool', examples: 'A tool the classifier cannot name' }
  }

/** The trusted MCP server levels (§6, amended 2026-10-30), one line each. */
export const MCP_TRUST_META: Readonly<
  Record<McpTrustLevel, { label: string; description: string }>
> = {
  read: { label: 'Reads', description: 'Every tool on it counts as a read and runs unasked.' },
  all: {
    label: 'All tools',
    description: 'Every tool on it runs unasked, and you see it in the feed.'
  }
}

const GIT_GRANT_VERB: Readonly<Record<GitGrantAction, string>> = {
  push: 'Push {target} to {remote}',
  'open-pr': 'Open a pull request for {target} on {remote}',
  merge: 'Merge {target} on {remote}',
  comment: 'Comment on {target} on {remote}'
}

/**
 * What approving lets happen, in plain words with code spans (markdown): the
 * one-shot grant it mints (D13), e.g. "Push `familiar/ws30-8` to `origin`, once."
 */
export function describeGrant(grant: GrantSpec): string {
  const code = (s: string): string => `\`${s.replace(/`/g, "'")}\``
  if (grant.kind === 'payload') return `Run this exact ${code(grant.tool)} call, once.`
  const sentence = GIT_GRANT_VERB[grant.action]
    .replace('{target}', code(grant.target))
    .replace('{remote}', code(grant.remote))
  return `${sentence}, once.`
}

export const TRIGGER_LABEL: Readonly<Record<RunTrigger, string>> = {
  goal: 'Goal',
  schedule: 'Schedule',
  'repo-event': 'Repo event',
  'ticket-event': 'Ticket event',
  resume: 'Resume',
  steer: 'Steer'
}

/** The Project access form's event source switches (spec-familiar-p3 §4.4), one line each. */
export const EVENT_SOURCE_META: Readonly<
  Record<EventSourceId, { label: string; description: string }>
> = {
  ci: {
    label: 'CI failures',
    description:
      "A GitHub Actions run failing on a branch Familiar pushed or opened a PR for opens a request with the failed log's tail. A re-run that passes updates it. Needs gh signed in."
  },
  board: {
    label: 'Board triggers',
    description:
      "A card that gains a label or enters a column a directive's Board triggers name opens a request under it, with the card pinned. Undo it before the request starts and it's withdrawn."
  },
  'gh-inbound': {
    label: 'New issues and PRs',
    description:
      'A new issue or PR on the GitHub repo, from anyone but you, opens a triage request: a summary, suggested labels and cards. Anything posted to GitHub waits for your approval. Needs gh signed in.'
  },
  release: {
    label: 'Releases and tags',
    description:
      'A new tag, or a GitHub release when gh is signed in, opens a request that drafts release notes from the commits since the previous tag as a markdown artifact. Publishing them to GitHub waits for your approval.'
  }
}

/** The Schedules list's kind badges (spec-familiar-p3 §4.3). */
export const SCHEDULE_KIND_META: Readonly<
  Record<FamiliarScheduleKind, { label: string; icon: string }>
> = {
  brief: { label: 'Brief', icon: 'i-lucide-newspaper' },
  catalog: { label: 'Catalog', icon: 'i-lucide-refresh-cw' },
  upkeep: { label: 'Upkeep', icon: 'i-lucide-list-checks' },
  request: { label: 'Recurring', icon: 'i-lucide-repeat' },
  deferred: { label: 'Once', icon: 'i-lucide-calendar-clock' }
}

/** The Project access form's Claude billing choices (WS31-25), one line each. */
export const CLAUDE_BILLING_META: Readonly<
  Record<ClaudeBilling, { label: string; description: string }>
> = {
  overflow: {
    label: 'Subscription, then credits',
    description:
      'Runs on your Claude subscription; once a quota window passes 80%, runs on API credits instead of waiting.'
  },
  subscription: {
    label: 'Subscription only',
    description: 'Runs on your Claude subscription and waits while a quota window is past 80%.'
  },
  api: {
    label: 'API credits',
    description: 'Every run bills the Anthropic API key in Settings → Providers & Keys.'
  }
}

/** What a run was billed to, for the Runs tab. */
export const RUN_BILLING_LABEL: Readonly<Record<RunBilling, string>> = {
  subscription: 'Subscription',
  api: 'API credits'
}

export const ACCESS_STATUS_BADGE: Readonly<
  Record<AccessStatus, { label: string; color: BadgeColor; icon: string }>
> = {
  draft: { label: 'Needs approval', color: 'warning', icon: 'i-lucide-file-pen-line' },
  active: { label: 'Active', color: 'success', icon: 'i-lucide-circle-play' },
  paused: { label: 'Paused', color: 'neutral', icon: 'i-lucide-circle-pause' }
}

/** A directive's state, as the Directives tab shows it (SK6). */
export const DIRECTIVE_STATUS_BADGE: Readonly<
  Record<DirectiveStatus, { label: string; color: BadgeColor; icon: string }>
> = {
  draft: { label: 'Needs approval', color: 'warning', icon: 'i-lucide-file-pen-line' },
  live: { label: 'Live', color: 'success', icon: 'i-lucide-circle-play' },
  paused: { label: 'Paused', color: 'neutral', icon: 'i-lucide-circle-pause' }
}

/** A status badge; `spin` marks a live loader icon. */
export interface StatusBadge {
  label: string
  color: BadgeColor
  icon: string
  spin?: boolean
}

export const CHAIN_STATUS_BADGE: Readonly<Record<ChainStatus, StatusBadge>> = {
  running: { label: 'Running', color: 'primary', icon: 'i-lucide-loader-circle', spin: true },
  waiting: { label: 'Waiting', color: 'neutral', icon: 'i-lucide-hourglass' },
  parked: { label: 'Parked', color: 'warning', icon: 'i-lucide-octagon-pause' },
  landing: { label: 'Landing', color: 'info', icon: 'i-lucide-git-merge' },
  landed: { label: 'Landed', color: 'success', icon: 'i-lucide-git-pull-request' },
  stopped: { label: 'Stopped', color: 'neutral', icon: 'i-lucide-square' }
}

/** A chain's badge, with Paused over its status while you have it paused. */
export function chainBadge(chain: Chain): StatusBadge {
  if (chain.pausedAt && (chain.status === 'running' || chain.status === 'waiting')) {
    return { label: 'Paused', color: 'neutral', icon: 'i-lucide-circle-pause' }
  }
  return CHAIN_STATUS_BADGE[chain.status]
}

/** A failed chain step's kind, as its badge says it. */
export const CHAIN_FAILURE_LABEL: Readonly<Record<ChainFailureKind, string>> = {
  checks: 'New check failures',
  run: 'Run stopped',
  restart: 'Kleron restarted',
  blocked: 'Blocked',
  'no-commits': 'No commits',
  uncommitted: 'Uncommitted changes',
  branch: "Branch can't merge"
}

/** Run states a steer reaches: live, queued, or stopped and not yet acted on (main decides the rest). */
const STEERABLE: ReadonlySet<Run['state']> = new Set<Run['state']>([
  'queued',
  'running',
  'interrupted',
  'parked',
  'waiting-approval'
])

/** Whether Steer… applies to `run`: a Tell Familiar… turn can't be the scope of another. */
export function isSteerable(run: Run): boolean {
  return STEERABLE.has(run.state) && !run.recovery?.resolution && !isSupervisorRun(run)
}

/** What a chain's runs cost, from the runs the store holds. */
export function chainSpend(chain: Chain, runs: readonly Run[]): number {
  const ids = new Set(chainRunIds(chain))
  return runs.reduce((sum, r) => (ids.has(r.id) ? sum + r.costUsd : sum), 0)
}

/** "3 runs/day · 10 min · $1.00/day · API credits", with 0 read as the default or no limit. */
export function describeAllowance(a: AccessAllowance): string {
  return [
    a.runsPerDay > 0 ? `${a.runsPerDay} runs/day` : 'Unlimited runs',
    a.runTimeoutMinutes > 0 ? `${a.runTimeoutMinutes} min/run` : 'Default run limit',
    a.dailyCapUsd > 0 ? `$${a.dailyCapUsd.toFixed(2)}/day` : 'Default daily cap',
    CLAUDE_BILLING_META[claudeBillingOf(a)].label
  ].join(' · ')
}

/** One line for a directive's schedule: its zone, hours and catch-up choice. */
export function describeSchedule(s: DirectiveSchedule | null): string {
  if (!s) return 'Not set'
  const quiet = s.quietPeriods.length
  return [
    s.timezone,
    s.workingHours ? `${s.workingHours.start}–${s.workingHours.end}` : 'any hour',
    quiet ? `${quiet} quiet ${quiet === 1 ? 'period' : 'periods'}` : '',
    s.offerCatchUp ? 'offers catch-ups' : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

export interface RunEventLine {
  /** The event type without its `agent:` or `familiar:` prefix. */
  kind: string
  detail: string
  /** A Familiar event (policy, approval, request, retry) rather than an agent one. */
  familiar: boolean
  error: boolean
}

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }>
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

/**
 * A tool call's `activity` row as the parts ChatToolCard takes (spec-familiar-summary
 * §4.6); null for any other event. No `filePath`: the run's paths resolve through
 * the timeline's file roots instead.
 */
export function activityToolParts(
  event: unknown
): { toolUse: ToolUsePart; result?: ToolResultPart } | null {
  const e = event as RunActivityEvent | null
  if (e?.kind !== 'activity' || !e.toolName) return null
  const toolUse: ToolUsePart = {
    type: 'tool-use',
    toolName: e.toolName,
    callId: e.callId,
    summary: e.summary ?? e.toolName,
    ...(e.toolInput && { toolInput: e.toolInput })
  }
  if (e.result === undefined) return { toolUse }
  return {
    toolUse,
    result: { type: 'tool-result', callId: e.callId, content: e.result, isError: e.isError }
  }
}

/** One timeline line for a compact event (RunEngine's `compactEvent`, a text `activity` row or a `familiar:*` record). */
export function describeRunEvent(event: unknown): RunEventLine {
  const e = (event && typeof event === 'object' ? event : {}) as Record<string, unknown>
  if (e.kind === 'activity') {
    return { kind: 'text', detail: text(e.text), familiar: false, error: false }
  }
  if (e.kind === 'steer') {
    const detail = e.interrupt === true ? `${text(e.message)} (interrupted)` : text(e.message)
    return { kind: 'steer', detail, familiar: true, error: false }
  }
  const type = text(e.type) || 'event'
  const familiar = type.startsWith('familiar:')
  const kind = type.replace(/^(agent|familiar|turn):/, '')
  let detail: string
  if (type === 'familiar:policy') {
    detail = [text(e.decision), text(e.actionClass), text(e.tool), text(e.reason)]
      .filter(Boolean)
      .join(' · ')
  } else if (type === 'familiar:route') {
    detail = text(e.fellBack)
      ? `${text(e.profile)}: fell back · ${text(e.fellBack)}`
      : [
          text(e.profile),
          `${text(e.model)} (${text(e.tier)})`,
          text(e.escalatedFrom) && `escalated from ${text(e.escalatedFrom)}`
        ]
          .filter(Boolean)
          .join(' · ')
  } else if (type === 'familiar:approval') {
    detail = `#${text(e.approvalId)} ${text(e.decision)}${e.via === 'connector' ? ' from the chat app' : ''}`
  } else {
    const tool = text(e.toolName)
    detail = tool
      ? [tool, text(e.toolInput)].filter(Boolean).join(' ')
      : text(e.summary) || text(e.reason) || text(e.message) || text(e.content) || text(e.model)
  }
  return {
    kind,
    detail,
    familiar,
    error: e.isError === true || type === 'agent:error' || type === 'familiar:retry'
  }
}
