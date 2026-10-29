// familiar/mandates.ts — the mandate lifecycle (spec-familiar §7): drafts from
// the panel's form, approval, pause and resume. Changing what a mandate may do
// (its project, schedule, allowance, agent or tiers) clears its approval and
// sends it back to draft. A project has at most one active access. The Project
// access form edits the ceiling alone (`saveProjectAccess`); the mandate calls
// edit it through its default directive. Directives (spec-familiar-sidekick
// SK5, SK6) only narrow their access: a looser tier or a bigger budget is
// refused, and only a schedule or an agent swap needs approval. Electron-free.

import path from 'path'
import {
  DEFAULT_CLAUDE_BILLING,
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_ROUTED_AGENT_ID,
  SIDEKICK_DIRECTIVE_NAME,
  claudeBillingOf,
  directiveNeedsApproval,
  type ClaudeBilling,
  type Directive,
  type DirectiveBudget,
  type DirectiveInput,
  type DirectiveMatch,
  type Mandate,
  type MandateAllowance,
  type MandateAgent,
  type MandateInput,
  type MandateSchedule,
  type PolicyTier,
  type ProjectAccess,
  type ProjectAccessInput,
  type RequestSource,
  type ScheduledJob,
  type TierOverrides,
  type WallTimeWindow,
  type Weekday
} from '../../shared/familiar/types'
import { DEFAULT_TIERS, isOverridable, stricter } from '../../shared/familiar/tiers'
import { isTimeZone, parseWallTime } from '../../shared/familiar/wallClock'
import { FAMILIAR_EFFORTS, checkAgent } from './runAgent'
import { defaultDirectiveId, type FamiliarStore } from './store'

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
  const access = prior && store.getAccess(prior.id)
  const billing = prior ? claudeBillingOf(prior.allowance) : DEFAULT_CLAUDE_BILLING
  const fields = {
    name,
    projectRoot: path.resolve(input.projectRoot),
    body: input.body.trim(),
    allowance: checkAllowance(input.allowance, billing),
    agent:
      input.agent === undefined
        ? (access?.agent ?? null)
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
    return getMandate(store, mandate.id)
  }

  if (prior.kind !== 'project') throw new Error(`"${prior.name}" isn't a project mandate.`)
  // The ceiling's own tiers and agent, not the default directive's merged ones.
  const next: Mandate = { ...prior, ...fields, updatedAt: clock.now }
  if (needsReapproval(prior, next)) {
    next.status = 'draft'
    next.approvedAt = null
  }
  store.saveMandate(next)
  return getMandate(store, next.id)
}

/**
 * Create a draft project access, or edit one (SK5): the ceiling alone, so the
 * directives under it keep their briefs and schedules. A new one gets Sidekick
 * as its default directive. Changing what it may spend or do clears its
 * approval (§7).
 */
export function saveProjectAccess(
  store: FamiliarStore,
  input: ProjectAccessInput,
  clock: MandateClock
): ProjectAccess {
  const name = input.name.trim()
  if (!name) throw new Error('Give the project access a name.')
  if (!input.projectRoot.trim() || !path.isAbsolute(input.projectRoot)) {
    throw new Error("The project root must be the absolute path of the project's main checkout.")
  }
  const prior = input.id ? getAccess(store, input.id) : null
  if (prior && prior.kind !== 'project') throw new Error(`"${prior.name}" isn't a project access.`)
  const fields = {
    name,
    projectRoot: path.resolve(input.projectRoot),
    allowance: checkAllowance(
      input.allowance,
      prior ? claudeBillingOf(prior.allowance) : DEFAULT_CLAUDE_BILLING
    ),
    agent:
      input.agent === undefined
        ? (prior?.agent ?? null)
        : input.agent && checkMandateAgent(input.agent, 'The project access'),
    routingProfile: input.routingProfile || null,
    tierOverrides: checkOverrides(input.tierOverrides),
    ...(input.checks !== undefined && { checks: checkChecks(input.checks) }),
    ...(input.humanLabels !== undefined && { humanLabels: checkLabels(input.humanLabels) })
  }

  if (!prior) {
    const access: ProjectAccess = {
      id: clock.mintId(),
      kind: 'project',
      status: 'draft',
      channels: ['desktop'],
      checks: [],
      approvedAt: null,
      createdAt: clock.now,
      updatedAt: clock.now,
      ...fields
    }
    store.saveAccess(access)
    directiveOf(store, access.id)
    return access
  }

  const next: ProjectAccess = { ...prior, ...fields, updatedAt: clock.now }
  if (accessChanged(prior, next)) {
    next.status = 'draft'
    next.approvedAt = null
  }
  store.saveAccess(next)
  return next
}

/** Approve a draft (or re-approve an edited mandate), making it active. */
export function approveMandate(store: FamiliarStore, id: string, now: number): Mandate {
  const access = getAccess(store, id)
  if (access.status === 'active') return getMandate(store, id)
  assertNoOtherActive(store, access)
  store.saveAccess({ ...access, status: 'active', approvedAt: now, updatedAt: now })
  return getMandate(store, id)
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
    ? ids.map((id) => getAccess(store, id))
    : store.listAccesses({ status: 'active' })
  if (ids) {
    const idle = targets.find((a) => a.status !== 'active')
    if (idle) throw new Error(`"${idle.name}" is ${idle.status}, not active.`)
  }
  return targets.map((a) => {
    store.saveAccess({ ...a, status: 'paused', updatedAt: now })
    return getMandate(store, a.id)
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
    ? ids.map((id) => getAccess(store, id))
    : store.listAccesses({ status: 'paused' })
  const resumed: Mandate[] = []
  for (const a of targets) {
    if (a.status !== 'paused') {
      if (ids) throw new Error(`"${a.name}" is ${a.status}, not paused.`)
      continue
    }
    if (!ids && otherActive(store, a)) continue
    assertNoOtherActive(store, a)
    store.saveAccess({ ...a, status: 'active', updatedAt: now })
    resumed.push(getMandate(store, a.id))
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
 * keeps the status and approvals, since the edit is confirmed already. The
 * brief and schedule are the directive's (`directiveId`, else the default);
 * the allowance and tiers are the access's.
 */
export function reviseMandate(
  store: FamiliarStore,
  id: string,
  revision: MandateRevision,
  now: number,
  directiveId?: string
): Mandate {
  const access = getAccess(store, id)
  if (revision.allowance || revision.tierOverrides) {
    store.saveAccess({
      ...access,
      ...(revision.allowance && {
        allowance: checkAllowance(
          { ...access.allowance, ...revision.allowance },
          claudeBillingOf(access.allowance)
        )
      }),
      ...(revision.tierOverrides && { tierOverrides: checkOverrides(revision.tierOverrides) }),
      updatedAt: now
    })
  }
  if (revision.body !== undefined || revision.schedule !== undefined) {
    const directive = directiveOf(store, id, directiveId)
    store.saveDirective({
      ...directive,
      ...(revision.body !== undefined && { body: revision.body.trim() }),
      ...(revision.schedule !== undefined && { schedule: checkSchedule(revision.schedule) }),
      updatedAt: now
    })
  }
  return getMandate(store, id, directiveId)
}

// ── Directives (SK5, SK6) ────────────────────────────────────────────────────

const SOURCES: ReadonlySet<RequestSource> = new Set(['tell', 'ui', 'chat', 'schedule'])

/**
 * Create a directive under an access, or edit one (SK6). Its tiers and budget
 * may only narrow the access's, and a looser one is refused. It is live at
 * once unless it schedules or swaps the agent; changing either sends it back
 * to draft for approval. The access's first directive becomes its default.
 */
export function saveDirective(
  store: FamiliarStore,
  input: DirectiveInput,
  clock: MandateClock
): Directive {
  const access = getAccess(store, input.accessId)
  const prior = input.id ? store.getDirective(input.id) : null
  if (input.id && !prior) throw new Error(`No Familiar directive ${input.id}.`)
  if (prior && prior.accessId !== access.id) {
    throw new Error(`"${prior.name}" belongs to another project access.`)
  }
  const name = input.name.trim()
  if (!name) throw new Error('Give the directive a name.')
  const agent =
    input.agent === undefined
      ? prior?.agent
      : (input.agent && checkMandateAgent(input.agent, 'The directive')) || undefined
  const schedule =
    input.schedule === undefined ? (prior?.schedule ?? null) : checkSchedule(input.schedule)
  const tierOverrides =
    input.tierOverrides === undefined
      ? prior?.tierOverrides
      : checkDirectiveTiers(access, input.tierOverrides)
  const budget =
    input.budget === undefined ? prior?.budget : input.budget && checkBudget(access, input.budget)
  const match = input.match === undefined ? prior?.match : input.match && checkMatch(input.match)
  const routingProfile =
    input.routingProfile === undefined
      ? prior?.routingProfile
      : input.routingProfile?.trim() || undefined
  const fields = {
    name,
    purpose: (input.purpose ?? prior?.purpose ?? '').replace(/\s+/g, ' ').trim(),
    body: input.body.trim(),
    schedule,
    ...(agent && { agent }),
    ...(routingProfile && { routingProfile }),
    ...(tierOverrides && Object.keys(tierOverrides).length > 0 && { tierOverrides }),
    ...(budget && Object.keys(budget).length > 0 && { budget }),
    ...(match && Object.keys(match).length > 0 && { match })
  }
  const asks = directiveNeedsApproval(fields)
  const changedAsk =
    !!prior &&
    (JSON.stringify(prior.schedule ?? null) !== JSON.stringify(fields.schedule) ||
      JSON.stringify(prior.agent ?? null) !== JSON.stringify(fields.agent ?? null))
  const approvedAt = asks && (!prior || changedAsk) ? null : (prior?.approvedAt ?? null)
  const status =
    asks && approvedAt === null ? 'draft' : prior?.status === 'paused' ? 'paused' : 'live'
  const next: Directive = {
    id: prior?.id ?? clock.mintId(),
    accessId: access.id,
    isDefault: prior?.isDefault ?? !store.defaultDirective(access.id),
    createdAt: prior?.createdAt ?? clock.now,
    ...fields,
    status,
    approvedAt,
    updatedAt: clock.now
  }
  store.saveDirective(next)
  return next
}

/** Approve a draft directive's schedule or agent swap, making it live. */
export function approveDirective(store: FamiliarStore, id: string, now: number): Directive {
  const directive = getDirective(store, id)
  if (directive.status !== 'draft') return directive
  const next: Directive = { ...directive, status: 'live', approvedAt: now, updatedAt: now }
  store.saveDirective(next)
  return next
}

/**
 * Make a live directive its access's default: the one runs fall back to until
 * filing (§4.4) picks another.
 */
export function setDefaultDirective(store: FamiliarStore, id: string, now: number): Directive {
  const directive = getDirective(store, id)
  if (directive.isDefault) return directive
  if (directive.status !== 'live') {
    throw new Error(`"${directive.name}" isn't live, so it can't be the default. Approve it first.`)
  }
  store.setDefaultDirective(directive.accessId, id, now)
  return getDirective(store, id)
}

/**
 * Delete a directive, keeping its finished runs. The default can't go, nor one
 * that still works a workstream or has a run queued or under way.
 */
export function deleteDirective(store: FamiliarStore, id: string): Directive {
  const directive = getDirective(store, id)
  if (directive.isDefault) {
    throw new Error(`"${directive.name}" is the default. Make another one the default first.`)
  }
  const owned = store
    .listOwnerships({ mandateId: directive.accessId, status: 'active' })
    .find((o) => o.directiveId === id)
  if (owned) {
    throw new Error(
      `"${directive.name}" works the ${owned.workstream} workstream. Release it first.`
    )
  }
  const busy = store
    .listRuns({
      mandateId: directive.accessId,
      states: ['queued', 'running', 'waiting-approval']
    })
    .some((r) => r.directiveId === id)
  if (busy) {
    throw new Error(`"${directive.name}" has a run queued or under way. Let it finish first.`)
  }
  store.deleteDirective(id)
  return directive
}

function getDirective(store: FamiliarStore, id: string): Directive {
  const directive = store.getDirective(id)
  if (!directive) throw new Error(`No Familiar directive ${id}.`)
  return directive
}

/** The access's directive `directiveId`, or its default; one is seeded if it has none. */
export function directiveOf(
  store: FamiliarStore,
  accessId: string,
  directiveId?: string
): Directive {
  if (directiveId) {
    const d = store.getDirective(directiveId)
    if (!d || d.accessId !== accessId) {
      throw new Error(`No Familiar directive ${directiveId} under this project access.`)
    }
    return d
  }
  const found = store.defaultDirective(accessId)
  if (found) return found
  const access = getAccess(store, accessId)
  const seeded: Directive = {
    id: defaultDirectiveId(accessId),
    accessId,
    name: SIDEKICK_DIRECTIVE_NAME,
    purpose: '',
    body: '',
    status: 'live',
    isDefault: true,
    schedule: null,
    approvedAt: access.approvedAt,
    createdAt: access.createdAt,
    updatedAt: access.updatedAt
  }
  store.saveDirective(seeded)
  return seeded
}

/**
 * The directive's tiers, each stricter than the access's (SK6). One that
 * matches the ceiling adds nothing and is dropped; a looser one is refused.
 */
function checkDirectiveTiers(access: ProjectAccess, overrides: TierOverrides): TierOverrides {
  const out: TierOverrides = {}
  for (const [key, tier] of Object.entries(overrides) as [keyof TierOverrides, PolicyTier][]) {
    if (!tier) continue
    checkTier(key, tier)
    const ceiling = access.tierOverrides[key] ?? DEFAULT_TIERS[key]
    if (stricter(ceiling, tier)) {
      throw new Error(
        `A directive can't loosen "${key}" past the project's ${ceiling}. Change the project access instead.`
      )
    }
    if (tier !== ceiling) out[key] = tier
  }
  return out
}

/** A sub-budget within the access's caps (SK6); a zero cap on the access is the default, so unchecked here. */
function checkBudget(access: ProjectAccess, budget: DirectiveBudget): DirectiveBudget {
  const out: DirectiveBudget = {}
  const a = access.allowance
  if (budget.dailyCapUsd !== undefined) {
    const cap = Math.round(nonNegative(budget.dailyCapUsd, 'The daily cap') * 100) / 100
    if (a.dailyCapUsd > 0 && cap > a.dailyCapUsd) {
      throw new Error(
        `A directive's daily cap can't be over the project's $${a.dailyCapUsd.toFixed(2)}.`
      )
    }
    out.dailyCapUsd = cap
  }
  if (budget.runsPerDay !== undefined) {
    const runs = Math.round(nonNegative(budget.runsPerDay, 'Runs per day'))
    if (a.runsPerDay > 0 && runs > a.runsPerDay) {
      throw new Error(`A directive can't have more than the project's ${a.runsPerDay} runs a day.`)
    }
    out.runsPerDay = runs
  }
  return out
}

function checkMatch(match: DirectiveMatch): DirectiveMatch {
  const words = (xs: string[] | undefined): string[] | undefined => {
    const out = [...new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))]
    return out.length ? out : undefined
  }
  const sources = match.sources?.filter((s) => SOURCES.has(s))
  if (match.sources && sources?.length !== match.sources.length) {
    throw new Error(`Match sources are ${[...SOURCES].join(', ')}.`)
  }
  const labels = words(match.labels)
  const workstreams = words(match.workstreams)
  return {
    ...(labels && { labels }),
    ...(workstreams && { workstreams }),
    ...(sources?.length && { sources: [...new Set(sources)] })
  }
}

function nonNegative(n: number, what: string): number {
  if (!Number.isFinite(n) || n < 0) throw new Error(`${what} can't be negative.`)
  return n
}

function getAccess(store: FamiliarStore, id: string): ProjectAccess {
  const access = store.getAccess(id)
  if (!access) throw new Error(`No Familiar mandate ${id}.`)
  return access
}

function getMandate(store: FamiliarStore, id: string, directiveId?: string): Mandate {
  const mandate = store.getMandate(id, directiveId)
  if (!mandate) throw new Error(`No Familiar mandate ${id}.`)
  return mandate
}

function otherActive(store: FamiliarStore, access: ProjectAccess): ProjectAccess | undefined {
  const root = access.projectRoot
  if (!root) return undefined
  return store
    .listAccesses({ status: 'active', kind: access.kind })
    .find((a) => a.id !== access.id && a.projectRoot && samePath(a.projectRoot, root))
}

/** The RunEngine runs a project's one active access, so keep it to one. */
function assertNoOtherActive(store: FamiliarStore, access: ProjectAccess): void {
  const other = otherActive(store, access)
  if (other) {
    throw new Error(`"${other.name}" is already active for this project. Pause it first.`)
  }
}

/**
 * §7: changes to the schedule (a job's agent included) need re-approval, and so
 * does any change `accessChanged` finds.
 */
function needsReapproval(prior: Mandate, next: Mandate): boolean {
  return (
    accessChanged(prior, next) || JSON.stringify(prior.schedule) !== JSON.stringify(next.schedule)
  )
}

/**
 * §7: changes to the allowance (Claude billing included), agent or tiers need
 * re-approval, since each changes what the access spends; so do a new project
 * and new checks, which the host runs unasked (CH6).
 */
function accessChanged(prior: ProjectAccess, next: ProjectAccess): boolean {
  return (
    !samePath(prior.projectRoot ?? '', next.projectRoot ?? '') ||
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

/** Card labels that keep a card for a human (CH1): trimmed, once each. */
function checkLabels(labels: string[]): string[] {
  return [...new Set(labels.map((l) => l.trim()).filter(Boolean))]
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
    checkTier(key, tier)
    if (tier !== DEFAULT_TIERS[key]) out[key] = tier
  }
  return out
}

function checkTier(key: keyof TierOverrides, tier: PolicyTier): void {
  if (!(key in DEFAULT_TIERS)) throw new Error(`Unknown action class "${key}".`)
  if (!isOverridable(key)) throw new Error(`The "${key}" tier is fixed and can't be overridden.`)
  if (!TIERS.has(tier)) throw new Error(`Unknown tier "${tier}" for "${key}".`)
}
