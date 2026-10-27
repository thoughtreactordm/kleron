// ---------------------------------------------------------------------------
// Presentation helpers for the FamiliarPanel (spec-familiar §5.10, §6, §7):
// labels and badge colours for tiers, action classes, triggers and mandate
// states, and a one-line reading of a stored run event. Pure, so the copy
// lives in one place and the tabs stay templates.
// ---------------------------------------------------------------------------

import {
  claudeBillingOf,
  type ActionClass,
  type ClaudeBilling,
  type MandateAllowance,
  type RunBilling,
  type MandateSchedule,
  type MandateStatus,
  type PolicyTier,
  type RunTrigger
} from '@shared/familiar/types'

type BadgeColor = 'neutral' | 'primary' | 'success' | 'info' | 'warning' | 'error'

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
    read: { label: 'Read', examples: 'Files, git log and diff, tickets, PRs, connector reads' },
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
    unknown: { label: 'Unknown tool', examples: 'A tool the classifier cannot name' }
  }

export const TRIGGER_LABEL: Readonly<Record<RunTrigger, string>> = {
  goal: 'Goal',
  schedule: 'Schedule',
  'repo-event': 'Repo event',
  'ticket-event': 'Ticket event',
  resume: 'Resume'
}

/** The mandate form's Claude billing choices (WS31-25), one line each. */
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

export const MANDATE_STATUS_BADGE: Readonly<
  Record<MandateStatus, { label: string; color: BadgeColor; icon: string }>
> = {
  draft: { label: 'Needs approval', color: 'warning', icon: 'i-lucide-file-pen-line' },
  active: { label: 'Active', color: 'success', icon: 'i-lucide-circle-play' },
  paused: { label: 'Paused', color: 'neutral', icon: 'i-lucide-circle-pause' }
}

/** "3 runs/day · 10 min · $1.00/day · API credits", with 0 read as the default or no limit. */
export function describeAllowance(a: MandateAllowance): string {
  return [
    a.runsPerDay > 0 ? `${a.runsPerDay} runs/day` : 'Unlimited runs',
    a.runTimeoutMinutes > 0 ? `${a.runTimeoutMinutes} min/run` : 'Default run limit',
    a.dailyCapUsd > 0 ? `$${a.dailyCapUsd.toFixed(2)}/day` : 'Default daily cap',
    CLAUDE_BILLING_META[claudeBillingOf(a)].label
  ].join(' · ')
}

/** One line for a mandate's schedule: its zone, hours and catch-up choice. */
export function describeSchedule(s: MandateSchedule | null): string {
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

/** One timeline line for a compact event (RunEngine's `compactEvent` or a `familiar:*` record). */
export function describeRunEvent(event: unknown): RunEventLine {
  const e = (event && typeof event === 'object' ? event : {}) as Record<string, unknown>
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
    detail = `#${text(e.approvalId)} ${text(e.decision)}`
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
