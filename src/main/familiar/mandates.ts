// familiar/mandates.ts — the mandate lifecycle (spec-familiar §7): drafts from
// the panel's form, approval, pause and resume. Changing what a mandate may do
// (its project, schedule, allowance, agent or tiers) clears its approval and
// sends it back to draft. A project has at most one active mandate. Electron-free.

import path from 'path'
import {
  DEFAULT_CLAUDE_BILLING,
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_ROUTED_AGENT_ID,
  claudeBillingOf,
  type ClaudeBilling,
  type Mandate,
  type MandateAllowance,
  type MandateAgent,
  type MandateInput,
  type MandateSchedule,
  type PolicyTier,
  type ScheduledJob,
  type TierOverrides,
  type WallTimeWindow,
  type Weekday
} from '../../shared/familiar/types'
import { DEFAULT_TIERS, isOverridable } from '../../shared/familiar/tiers'
import { isTimeZone, parseWallTime } from '../../shared/familiar/wallClock'
import { FAMILIAR_EFFORTS, checkAgent } from './runAgent'
import type { FamiliarStore } from './store'

export interface MandateClock {
  now: number
  mintId: () => string
}

const TIERS: ReadonlySet<PolicyTier> = new Set(['auto', 'auto-report', 'ask', 'never'])

const BILLINGS: ReadonlySet<ClaudeBilling> = new Set(['subscription', 'api', 'overflow'])

const samePath = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

/** Create a draft project mandate, or edit one. */
export function saveMandate(
  store: FamiliarStore,
  input: MandateInput,
  clock: MandateClock
): Mandate {
  const name = input.name.trim()
  if (!name) throw new Error('Give the mandate a name.')
  if (!input.projectRoot.trim() || !path.isAbsolute(input.projectRoot)) {
    throw new Error("The project root must be the absolute path of the project's main checkout.")
  }
  // An edit that leaves billing out keeps the mandate's; a new mandate overflows.
  const prior = input.id ? getMandate(store, input.id) : null
  const billing = prior ? claudeBillingOf(prior.allowance) : DEFAULT_CLAUDE_BILLING
  const fields = {
    name,
    projectRoot: path.resolve(input.projectRoot),
    body: input.body.trim(),
    allowance: checkAllowance(input.allowance, billing),
    agent:
      input.agent === undefined
        ? (prior?.agent ?? null)
        : input.agent && checkMandateAgent(input.agent, 'The mandate'),
    routingProfile: input.routingProfile || null,
    tierOverrides: checkOverrides(input.tierOverrides),
    ...(input.schedule !== undefined && { schedule: checkSchedule(input.schedule) }),
    ...(input.checks !== undefined && { checks: checkChecks(input.checks) })
  }

  if (!prior) {
    const mandate: Mandate = {
      id: clock.mintId(),
      kind: 'project',
      status: 'draft',
      schedule: null,
      channels: ['desktop'],
      checks: [],
      approvedAt: null,
      createdAt: clock.now,
      updatedAt: clock.now,
      ...fields
    }
    store.saveMandate(mandate)
    return mandate
  }

  if (prior.kind !== 'project') throw new Error(`"${prior.name}" isn't a project mandate.`)
  const next: Mandate = { ...prior, ...fields, updatedAt: clock.now }
  if (needsReapproval(prior, next)) {
    next.status = 'draft'
    next.approvedAt = null
  }
  store.saveMandate(next)
  return next
}

/** Approve a draft (or re-approve an edited mandate), making it active. */
export function approveMandate(store: FamiliarStore, id: string, now: number): Mandate {
  const mandate = getMandate(store, id)
  if (mandate.status === 'active') return mandate
  assertNoOtherActive(store, mandate)
  const next: Mandate = { ...mandate, status: 'active', approvedAt: now, updatedAt: now }
  store.saveMandate(next)
  return next
}

/**
 * Pause active mandates: no new runs start, and the current one finishes or
 * parks (§7). `ids` omitted pauses every active mandate. Returns the paused.
 */
export function pauseMandates(
  store: FamiliarStore,
  ids: string[] | undefined,
  now: number
): Mandate[] {
  const targets = ids
    ? ids.map((id) => getMandate(store, id))
    : store.listMandates({ status: 'active' })
  if (ids) {
    const idle = targets.find((m) => m.status !== 'active')
    if (idle) throw new Error(`"${idle.name}" is ${idle.status}, not active.`)
  }
  return targets.map((m) => {
    const next: Mandate = { ...m, status: 'paused', updatedAt: now }
    store.saveMandate(next)
    return next
  })
}

/**
 * Resume paused mandates. `ids` omitted resumes every paused one, skipping any
 * whose project already has an active mandate. Returns the resumed.
 */
export function resumeMandates(
  store: FamiliarStore,
  ids: string[] | undefined,
  now: number
): Mandate[] {
  const targets = ids
    ? ids.map((id) => getMandate(store, id))
    : store.listMandates({ status: 'paused' })
  const resumed: Mandate[] = []
  for (const m of targets) {
    if (m.status !== 'paused') {
      if (ids) throw new Error(`"${m.name}" is ${m.status}, not paused.`)
      continue
    }
    if (!ids && otherActive(store, m)) continue
    assertNoOtherActive(store, m)
    const next: Mandate = { ...m, status: 'active', updatedAt: now }
    store.saveMandate(next)
    resumed.push(next)
  }
  return resumed
}

/** What a confirmed proposal writes; omitted fields keep the mandate's. */
export interface MandateRevision {
  body?: string
  allowance?: Partial<Omit<MandateAllowance, 'claudeBilling'>>
  schedule?: MandateSchedule | null
  tierOverrides?: TierOverrides
}

/**
 * Apply a confirmed edit (spec-familiar-summary S11): a tighten, or a loosen
 * you approved on its proposal card. It goes through the form's checks but
 * keeps the mandate's status and approval, since the edit is confirmed already.
 */
export function reviseMandate(
  store: FamiliarStore,
  id: string,
  revision: MandateRevision,
  now: number
): Mandate {
  const prior = getMandate(store, id)
  const next: Mandate = {
    ...prior,
    ...(revision.body !== undefined && { body: revision.body.trim() }),
    ...(revision.allowance && {
      allowance: checkAllowance(
        { ...prior.allowance, ...revision.allowance },
        claudeBillingOf(prior.allowance)
      )
    }),
    ...(revision.schedule !== undefined && { schedule: checkSchedule(revision.schedule) }),
    ...(revision.tierOverrides && { tierOverrides: checkOverrides(revision.tierOverrides) }),
    updatedAt: now
  }
  store.saveMandate(next)
  return next
}

function getMandate(store: FamiliarStore, id: string): Mandate {
  const mandate = store.getMandate(id)
  if (!mandate) throw new Error(`No Familiar mandate ${id}.`)
  return mandate
}

function otherActive(store: FamiliarStore, mandate: Mandate): Mandate | undefined {
  const root = mandate.projectRoot
  if (!root) return undefined
  return store
    .listMandates({ status: 'active', kind: mandate.kind })
    .find((m) => m.id !== mandate.id && m.projectRoot && samePath(m.projectRoot, root))
}

/** The RunEngine runs a project's one active mandate, so keep it to one. */
function assertNoOtherActive(store: FamiliarStore, mandate: Mandate): void {
  const other = otherActive(store, mandate)
  if (other) {
    throw new Error(`"${other.name}" is already active for this project. Pause it first.`)
  }
}

/**
 * §7: changes to the schedule (a job's agent included), allowance (Claude
 * billing included), agent or tiers need re-approval, since each changes what
 * the mandate spends; so do a new project and new checks, which the host runs
 * unasked (CH6).
 */
function needsReapproval(prior: Mandate, next: Mandate): boolean {
  return (
    !samePath(prior.projectRoot ?? '', next.projectRoot ?? '') ||
    JSON.stringify(prior.schedule) !== JSON.stringify(next.schedule) ||
    JSON.stringify(prior.checks ?? []) !== JSON.stringify(next.checks ?? []) ||
    prior.allowance.runsPerDay !== next.allowance.runsPerDay ||
    prior.allowance.runTimeoutMinutes !== next.allowance.runTimeoutMinutes ||
    prior.allowance.dailyCapUsd !== next.allowance.dailyCapUsd ||
    claudeBillingOf(prior.allowance) !== claudeBillingOf(next.allowance) ||
    JSON.stringify(prior.agent) !== JSON.stringify(next.agent) ||
    !sameOverrides(prior.tierOverrides, next.tierOverrides)
  )
}

function sameOverrides(a: TierOverrides, b: TierOverrides): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof TierOverrides>
  for (const key of keys) if (a[key] !== b[key]) return false
  return true
}

function checkWindow(w: WallTimeWindow, what: string): WallTimeWindow {
  if (parseWallTime(w.start) === null || parseWallTime(w.end) === null) {
    throw new Error(`${what} need a start and end as HH:MM, 24-hour.`)
  }
  return { start: w.start, end: w.end }
}

function checkJob(job: ScheduledJob): ScheduledJob {
  if (!job.id || !job.templateId) throw new Error('A scheduled job needs an id and a template.')
  if (job.kind !== 'upkeep') throw new Error(`Unknown scheduled job kind "${job.kind}".`)
  const weekdays = [...new Set(job.weekdays)].sort()
  if (weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new Error('Weekdays run from 0 (Sunday) to 6 (Saturday).')
  }
  const times = [...new Set(job.times)].sort()
  if (times.some((t) => parseWallTime(t) === null)) {
    throw new Error('Job times must be HH:MM, 24-hour.')
  }
  const agent = job.agent ? checkMandateAgent(job.agent, 'The job') : null
  const options = Object.entries(job.options ?? {}).filter(
    ([key, n]) => key && typeof n === 'number' && Number.isFinite(n)
  )
  return {
    id: job.id,
    kind: job.kind,
    templateId: job.templateId,
    weekdays: weekdays as Weekday[],
    times,
    enabled: job.enabled !== false,
    ...(options.length > 0 && { options: Object.fromEntries(options) }),
    ...(agent && { agent })
  }
}

function checkSchedule(s: MandateSchedule | null): MandateSchedule | null {
  if (!s) return null
  if (!isTimeZone(s.timezone)) throw new Error(`"${s.timezone}" isn't a time zone Kleron knows.`)
  return {
    timezone: s.timezone,
    workingHours: s.workingHours ? checkWindow(s.workingHours, 'Working hours') : null,
    quietPeriods: (s.quietPeriods ?? []).map((q) => checkWindow(q, 'Quiet periods')),
    offerCatchUp: Boolean(s.offerCatchUp),
    jobs: (s.jobs ?? []).map(checkJob)
  }
}

function checkAllowance(a: MandateAllowance, billing: ClaudeBilling): MandateAllowance {
  const count = (n: number, what: string): number => {
    if (!Number.isFinite(n) || n < 0) throw new Error(`${what} can't be negative.`)
    return n
  }
  return {
    runsPerDay: Math.round(count(a.runsPerDay, 'Runs per day')),
    runTimeoutMinutes: Math.round(count(a.runTimeoutMinutes, 'The run time limit')),
    dailyCapUsd: Math.round(count(a.dailyCapUsd, 'The daily cap') * 100) / 100,
    claudeBilling: checkBilling(a.claudeBilling ?? billing)
  }
}

/**
 * A known agent on a verified brand (WS31-26), kept as the id you picked: the
 * form's own `<brand>:<model>`, so it reads back into the picker. The bare
 * default with no effort is no choice at all.
 */
function checkMandateAgent(agent: MandateAgent, what: string): MandateAgent | null {
  // Routed (WS31-27): the router picks the model, so only the effort is checked here.
  if (agent.id.trim() === FAMILIAR_ROUTED_AGENT_ID) {
    if (agent.effort && !FAMILIAR_EFFORTS.has(agent.effort)) {
      throw new Error(`${what}'s effort "${agent.effort}" isn't one Familiar knows.`)
    }
    return { id: FAMILIAR_ROUTED_AGENT_ID, ...(agent.effort && { effort: agent.effort }) }
  }
  const checked = checkAgent(agent)
  if (!checked.ok) throw new Error(`${what}'s agent won't run: ${checked.reason}.`)
  const id = agent.id.trim()
  if (id === FAMILIAR_DEFAULT_AGENT_ID && !agent.effort) return null
  return { id, ...(agent.effort && { effort: agent.effort }) }
}

const MAX_CHECKS = 10
const MAX_CHECK_LENGTH = 500

/** The chain's check commands (CH6): one shell line each, in order, blanks dropped. */
function checkChecks(checks: string[]): string[] {
  const out = checks.map((c) => c.trim()).filter(Boolean)
  if (out.length > MAX_CHECKS)
    throw new Error(`Keep the checks to ${MAX_CHECKS} commands or fewer.`)
  for (const command of out) {
    if (/[\r\n]/.test(command)) throw new Error('Each check is one command on one line.')
    if (command.length > MAX_CHECK_LENGTH) {
      throw new Error(`A check can be at most ${MAX_CHECK_LENGTH} characters.`)
    }
  }
  const repeated = out.find((c, i) => out.indexOf(c) !== i)
  if (repeated) throw new Error(`"${repeated}" is in the checks twice.`)
  return out
}

function checkBilling(billing: ClaudeBilling): ClaudeBilling {
  if (!BILLINGS.has(billing)) throw new Error(`Unknown Claude billing "${billing}".`)
  return billing
}

/** Keep real overrides only: a class set to its default tier is no override. */
function checkOverrides(overrides: TierOverrides): TierOverrides {
  const out: TierOverrides = {}
  for (const [key, tier] of Object.entries(overrides) as [keyof TierOverrides, PolicyTier][]) {
    if (!tier) continue
    if (!(key in DEFAULT_TIERS)) throw new Error(`Unknown action class "${key}".`)
    if (!isOverridable(key)) throw new Error(`The "${key}" tier is fixed and can't be overridden.`)
    if (!TIERS.has(tier)) throw new Error(`Unknown tier "${tier}" for "${key}".`)
    if (tier !== DEFAULT_TIERS[key]) out[key] = tier
  }
  return out
}
