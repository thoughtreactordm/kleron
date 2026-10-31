// familiar/proposals.ts — lasting edits a supervisor turn proposes
// (spec-familiar-summary S11, §4.5): what a change touches, before and after,
// whether it tightens or loosens Familiar's limits, and the access or
// directive write that applies it. A tighten applies at once; a loosen waits
// for your Approve. The engine owns the cards and the audit. Pure and
// Electron-free.

import type {
  ActionClass,
  FamiliarProposal,
  McpTrustLevel,
  PolicyTier,
  ProposalSide,
  ProposalTargetKind,
  RunScope,
  ScheduledJob,
  Weekday
} from '../../shared/familiar/types'
import {
  DEFAULT_TIERS,
  MCP_TRUST_RANK,
  isOverridable,
  mcpServerKey,
  mcpTrustOf
} from '../../shared/familiar/tiers'
import { defaultDirectiveSchedule } from '../../shared/familiar/wallClock'
import type { ScopeRevision } from './access'
import { scopeStatus } from './store'

/** What `kleron_familiar_propose` may change; each field fits one target kind. */
export interface ProposalChange {
  /** Directive: its brief, replaced whole. */
  instructions?: string
  dailyCapUsd?: number
  runsPerDay?: number
  runTimeoutMinutes?: number
  /** Directive: pause its project access (true) or resume it (false). */
  paused?: boolean
  /** Upkeep job: turn it on or off. */
  enabled?: boolean
  /** Upkeep job: take it off the schedule. */
  remove?: boolean
  weekdays?: Weekday[]
  times?: string[]
  /** Policy: a tier per action class. */
  tiers?: Partial<Record<ActionClass, PolicyTier>>
  /** Policy: a trust level per MCP server; `none` drops it from the list. */
  trust?: Record<string, McpTrustLevel | 'none'>
}

const FIELDS: Record<ProposalTargetKind, readonly (keyof ProposalChange)[]> = {
  directive: ['instructions', 'dailyCapUsd', 'runsPerDay', 'runTimeoutMinutes', 'paused'],
  upkeep: ['enabled', 'remove', 'weekdays', 'times'],
  policy: ['tiers', 'trust']
}

/** Strictness, least first: a tier further along tightens. */
const TIER_RANK: Record<PolicyTier, number> = { auto: 0, 'auto-report': 1, ask: 2, never: 3 }

type Target = FamiliarProposal['target']

/**
 * The scope a target edits: the directive whose schedule holds the job, else
 * the directive by its id (its brief is what an instruction edit rewrites),
 * else the access by its id through the first of its directives listed (the
 * default). Caps, status and tiers are always the access's own.
 */
export function targetScope(target: Target, scopes: RunScope[]): RunScope {
  if (target.kind === 'upkeep') {
    const owner = scopes.find((s) => s.directive.schedule?.jobs.some((j) => j.id === target.id))
    if (!owner)
      throw new Error(`No scheduled job ${target.id}. The directives list their jobs' ids.`)
    return owner
  }
  const work =
    scopes.find((s) => s.directive.id === target.id) ??
    scopes.find((s) => s.access.id === target.id)
  if (!work) throw new Error(`No Familiar directive or project access ${target.id}.`)
  return work
}

function jobOf(work: RunScope, jobId: string): ScheduledJob | undefined {
  return work.directive.schedule?.jobs.find((j) => j.id === jobId)
}

const sortedUnique = <T extends string | number>(xs: T[]): T[] => [...new Set(xs)].sort()

/** The target's current values for `keys`, as a proposal side. */
export function currentSide(
  target: Target,
  work: RunScope,
  keys: readonly (keyof ProposalSide)[]
): ProposalSide {
  const side: ProposalSide = {}
  const job = target.kind === 'upkeep' ? jobOf(work, target.id) : undefined
  if (target.kind === 'upkeep' && !job) throw new Error(`Scheduled job ${target.id} is gone.`)
  for (const key of keys) {
    switch (key) {
      case 'instructions':
        side.instructions = work.directive.body
        break
      case 'dailyCapUsd':
      case 'runsPerDay':
      case 'runTimeoutMinutes':
        side[key] = work.access.allowance[key]
        break
      case 'status': {
        const status = scopeStatus(work)
        if (status === 'draft') {
          throw new Error(`"${work.directive.name}" is a draft. Approve it first.`)
        }
        side.status = status
        break
      }
      case 'enabled':
        side.enabled = job!.enabled
        break
      case 'removed':
        side.removed = false
        break
      case 'weekdays':
        side.weekdays = sortedUnique(job!.weekdays)
        break
      case 'times':
        side.times = sortedUnique(job!.times)
        break
      case 'tiers':
      case 'trust':
      case 'job':
      case 'zone':
        break
    }
  }
  return side
}

/**
 * The access's own tier per class, as `tiers` reads it: a policy edit never
 * writes a directive's tightened view back into the ceiling.
 */
function currentTiers(work: RunScope, classes: ActionClass[]): ProposalSide['tiers'] {
  return Object.fromEntries(
    classes.map((cls) => [cls, work.access.tierOverrides[cls] ?? DEFAULT_TIERS[cls]])
  )
}

/** The access's own trust per server, as `trust` reads it (the ceiling, like `currentTiers`). */
function currentTrust(work: RunScope, servers: string[]): ProposalSide['trust'] {
  return Object.fromEntries(servers.map((s) => [s, mcpTrustOf(work.access.trustedMcp, s)]))
}

/**
 * What a change touches, before and after, with fields that change nothing
 * dropped. Throws when a field doesn't fit the target or nothing would change.
 */
export function proposalSides(
  target: Target,
  change: ProposalChange,
  work: RunScope
): { before: ProposalSide; after: ProposalSide } {
  const given = (Object.keys(change) as (keyof ProposalChange)[]).filter(
    (k) => change[k] !== undefined
  )
  const misfit = given.filter((k) => !FIELDS[target.kind].includes(k))
  if (misfit.length) {
    throw new Error(
      `A ${target.kind} proposal can't change ${misfit.join(', ')}. ` +
        `It changes ${FIELDS[target.kind].join(', ')}.`
    )
  }
  const after: ProposalSide = {}
  if (change.instructions !== undefined) after.instructions = change.instructions.trim()
  for (const key of ['dailyCapUsd', 'runsPerDay', 'runTimeoutMinutes'] as const) {
    const n = change[key]
    if (n === undefined) continue
    if (!Number.isFinite(n) || n < 0) throw new Error(`${key} can't be negative.`)
    after[key] = key === 'dailyCapUsd' ? Math.round(n * 100) / 100 : Math.round(n)
  }
  if (change.paused !== undefined) after.status = change.paused ? 'paused' : 'active'
  if (change.enabled !== undefined) after.enabled = change.enabled
  if (change.remove) after.removed = true
  if (change.weekdays !== undefined) {
    if (change.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw new Error('Weekdays run from 0 (Sunday) to 6 (Saturday).')
    }
    after.weekdays = sortedUnique(change.weekdays)
  }
  if (change.times !== undefined) {
    if (change.times.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) {
      throw new Error('Job times must be HH:MM, 24-hour.')
    }
    after.times = sortedUnique(change.times)
  }
  if (change.tiers) {
    const tiers = Object.entries(change.tiers) as [ActionClass, PolicyTier][]
    for (const [cls, tier] of tiers) {
      if (!(cls in DEFAULT_TIERS)) throw new Error(`Unknown action class "${cls}".`)
      if (!isOverridable(cls)) throw new Error(`The "${cls}" tier is fixed and can't change.`)
      if (!(tier in TIER_RANK)) throw new Error(`Unknown tier "${tier}" for "${cls}".`)
    }
    if (tiers.length) after.tiers = Object.fromEntries(tiers)
  }
  if (change.trust) {
    const trust = Object.entries(change.trust).map(([server, level]) => [server.trim(), level])
    for (const [server, level] of trust) {
      if (!server) throw new Error('Name the MCP server to trust.')
      if (!(level in MCP_TRUST_RANK))
        throw new Error(`Unknown trust level "${level}" for "${server}".`)
    }
    if (trust.length) after.trust = Object.fromEntries(trust)
  }

  const before = currentSide(target, work, Object.keys(after) as (keyof ProposalSide)[])
  if (after.tiers) {
    before.tiers = currentTiers(work, Object.keys(after.tiers) as ActionClass[])
    for (const cls of Object.keys(after.tiers) as ActionClass[]) {
      if (before.tiers![cls] === after.tiers[cls]) {
        delete before.tiers![cls]
        delete after.tiers[cls]
      }
    }
    if (!Object.keys(after.tiers).length) {
      delete before.tiers
      delete after.tiers
    }
  }
  if (after.trust) {
    before.trust = currentTrust(work, Object.keys(after.trust))
    for (const server of Object.keys(after.trust)) {
      if (before.trust![server] === after.trust[server]) {
        delete before.trust![server]
        delete after.trust[server]
      }
    }
    if (!Object.keys(after.trust).length) {
      delete before.trust
      delete after.trust
    }
  }
  for (const key of Object.keys(after) as (keyof ProposalSide)[]) {
    if (key !== 'tiers' && key !== 'trust' && sameValue(before[key], after[key])) {
      delete before[key]
      delete after[key]
    }
  }
  if (!Object.keys(after).length) throw new Error('That changes nothing: the values already match.')
  return { before, after }
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Whether the target still reads as `before`, so applying `after` does what the card says. */
export function isCurrent(target: Target, work: RunScope, before: ProposalSide): boolean {
  const keys = (Object.keys(before) as (keyof ProposalSide)[]).filter(
    (k) => k !== 'tiers' && k !== 'trust'
  )
  const now = currentSide(target, work, keys)
  if (before.tiers) now.tiers = currentTiers(work, Object.keys(before.tiers) as ActionClass[])
  if (before.trust) now.trust = currentTrust(work, Object.keys(before.trust))
  return sameValue(now, before)
}

const subset = <T>(xs: T[], of: T[]): boolean => xs.every((x) => of.includes(x))

/**
 * Tighten or loosen (S11). Tighten: a lower cap or limit, a stricter tier,
 * less MCP trust, a paused access, a paused or removed job, a narrower
 * cadence. Instruction
 * text and a new recurring request always loosen (spec open question 2, P4),
 * and so does a mix.
 */
export function classifyProposal(
  before: ProposalSide,
  after: ProposalSide
): FamiliarProposal['effect'] {
  const tightens: boolean[] = []
  if (after.instructions !== undefined) tightens.push(false)
  // A new recurring request spends unasked (P4), and so does a chat agent's one-off.
  if (after.job || after.deferred) tightens.push(false)
  for (const key of ['dailyCapUsd', 'runsPerDay', 'runTimeoutMinutes'] as const) {
    if (after[key] !== undefined) tightens.push(after[key] < (before[key] ?? Infinity))
  }
  if (after.status !== undefined) tightens.push(after.status === 'paused')
  if (after.enabled !== undefined) tightens.push(!after.enabled)
  if (after.removed !== undefined) tightens.push(after.removed)
  if (after.weekdays !== undefined) tightens.push(subset(after.weekdays, before.weekdays ?? []))
  if (after.times !== undefined) tightens.push(subset(after.times, before.times ?? []))
  for (const [cls, tier] of Object.entries(after.tiers ?? {}) as [ActionClass, PolicyTier][]) {
    const was = before.tiers?.[cls] ?? DEFAULT_TIERS[cls]
    tightens.push(TIER_RANK[tier] > TIER_RANK[was])
  }
  for (const [server, level] of Object.entries(after.trust ?? {})) {
    tightens.push(MCP_TRUST_RANK[level] < MCP_TRUST_RANK[before.trust?.[server] ?? 'none'])
  }
  return tightens.length > 0 && tightens.every(Boolean) ? 'tighten' : 'loosen'
}

/** The scope write `after` makes, and the status change it asks for, if any. */
export function proposalRevision(
  target: Target,
  work: RunScope,
  after: ProposalSide
): { revision: ScopeRevision | null; status: 'active' | 'paused' | null } {
  const revision: ScopeRevision = {}
  if (after.instructions !== undefined) revision.body = after.instructions
  const allowance = {
    ...(after.dailyCapUsd !== undefined && { dailyCapUsd: after.dailyCapUsd }),
    ...(after.runsPerDay !== undefined && { runsPerDay: after.runsPerDay }),
    ...(after.runTimeoutMinutes !== undefined && { runTimeoutMinutes: after.runTimeoutMinutes })
  }
  if (Object.keys(allowance).length) revision.allowance = allowance
  const schedule = work.directive.schedule
  if (after.job) {
    if (schedule && after.zone && schedule.timezone !== after.zone) {
      throw new Error(
        `"${work.directive.name}" now runs in ${schedule.timezone}, not ${after.zone}, so the ` +
          'times on this card would be wrong. Reject it and ask Familiar again.'
      )
    }
    const base = schedule ?? defaultDirectiveSchedule(after.zone)
    revision.schedule = { ...base, jobs: [...base.jobs, after.job] }
  } else if (target.kind === 'upkeep' && schedule) {
    const jobs = after.removed
      ? schedule.jobs.filter((j) => j.id !== target.id)
      : schedule.jobs.map((j) =>
          j.id !== target.id
            ? j
            : {
                ...j,
                ...(after.enabled !== undefined && { enabled: after.enabled }),
                ...(after.weekdays && { weekdays: after.weekdays }),
                ...(after.times && { times: after.times })
              }
        )
    revision.schedule = { ...schedule, jobs }
  }
  if (after.tiers) revision.tierOverrides = { ...work.access.tierOverrides, ...after.tiers }
  if (after.trust) {
    const changed = new Set(Object.keys(after.trust).map(mcpServerKey))
    revision.trustedMcp = [
      ...(work.access.trustedMcp ?? []).filter((t) => !changed.has(mcpServerKey(t.server))),
      ...Object.entries(after.trust).flatMap(([server, level]) =>
        level === 'none' ? [] : [{ server, level }]
      )
    ]
  }
  return {
    revision: Object.keys(revision).length ? revision : null,
    status: after.status ?? null
  }
}
