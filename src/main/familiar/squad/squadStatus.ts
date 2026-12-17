// familiar/squad/squadStatus.ts — what each Familiar's strip tile and peek
// show (spec-familiar-squad §7: R24, U1, U6), read from the host's jobs, asks
// and pauses. Pure, so it is tested without electron.

import type { AgentBrand } from '../../../shared/adapters/types'
import {
  API_BILLED_BRANDS,
  parseSquadSchedule,
  type Familiar,
  type FamiliarId,
  type Job,
  type SquadAsk,
  type SquadAskRecord,
  type SquadBrief,
  type SquadFamiliarRef
} from '../../../shared/familiar/squad'
import type {
  SquadAskView,
  SquadFamiliarStatus,
  SquadSummary
} from '../../../shared/familiar/squadThread'
import { localDay, nextWallSlot } from '../../../shared/familiar/wallClock'
import type { ProviderUsageSnapshot } from '../../../shared/providerUsage'
import { askNote } from './squadThreads'

export interface SquadStatusInput {
  familiars: readonly Familiar[]
  /** Every job, oldest first (the store's order). */
  jobs: readonly Job[]
  /** The open asks, oldest first. */
  asks: readonly SquadAskRecord[]
  pauses: { squad: boolean; familiars: ReadonlySet<string> }
  now: number
}

/** How many next-up titles a peek lists. */
const NEXT_UP_SHOWN = 2

/** An open ask as one line of a peek. */
export function askLabel(ask: SquadAsk): string {
  if (ask.kind === 'stuck') return `Stuck: ${ask.note}`
  if (ask.kind === 'route') return `Pick a Familiar for "${ask.title}"`
  if (ask.kind === 'domain') return `A new domain: ${ask.draft.name}`
  if (ask.kind === 'doc-edit') {
    return ask.target === 'you'
      ? `Update About you: ${ask.summary}`
      : `Update playbook: ${ask.summary}`
  }
  if (ask.kind === 'memory') {
    return `${ask.op === 'retire' ? 'Forget' : 'Remember'}: ${ask.entry.summary}`
  }
  return askNote(ask) ?? 'Waiting on you'
}

function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Each Familiar's tile and peek, in roster order. */
export function familiarStatuses(input: SquadStatusInput): SquadFamiliarStatus[] {
  const today = startOfDay(input.now)
  return input.familiars.map((f) => {
    const jobs = input.jobs.filter((j) => j.familiar === f.id)
    const running = jobs.find((j) => j.state === 'running') ?? null
    const next = jobs.filter((j) => j.state === 'queued' || j.state === 'parked')
    const asks = input.asks
      .filter((a) => a.familiar === f.id && a.state === 'open')
      .map((a) => ({ id: a.id, label: askLabel(a.ask), createdAt: a.createdAt }))
    const paused = input.pauses.familiars.has(f.id)
    const waitReason = running?.waitReason ?? next.find((j) => j.waitReason)?.waitReason ?? null
    const finished = jobs
      .filter((j) => (j.state === 'in-review' || j.state === 'done') && j.endedAt)
      .map((j) => j.endedAt!)
    const state: SquadFamiliarStatus['state'] = !f.on
      ? 'off'
      : asks.length
        ? 'needs-you'
        : running
          ? 'working'
          : paused || input.pauses.squad
            ? 'paused'
            : next.length && waitReason
              ? 'waiting'
              : 'idle'
    return {
      familiar: f.id,
      state,
      asks,
      job: running
        ? {
            id: running.id,
            title: running.title,
            spaceId: running.spaceId,
            chatId: running.chatId,
            ...(running.startedAt ? { startedAt: running.startedAt } : {})
          }
        : null,
      nextUp: next.slice(0, NEXT_UP_SHOWN).map((j) => j.title),
      tally: {
        doneToday: jobs.filter((j) => j.state === 'done' && (j.endedAt ?? 0) >= today).length,
        inReview: jobs.filter((j) => j.state === 'in-review').length,
        nextUp: next.length
      },
      waitReason,
      paused,
      squadPaused: input.pauses.squad,
      lastFinishedAt: finished.length ? Math.max(...finished) : null
    }
  })
}

/**
 * The open asks as Needs you lists them (R23, U2), oldest first. Each is
 * credited to its job's space, or a route ask to its card's. These are the
 * same records the tiles count, so the two agree.
 */
export function askViews(input: {
  familiars: readonly Familiar[]
  jobs: readonly Job[]
  asks: readonly SquadAskRecord[]
}): SquadAskView[] {
  const byId = new Map(input.familiars.map((f) => [f.id, f]))
  const jobs = new Map(input.jobs.map((j) => [j.id, j]))
  const ref = (id: FamiliarId): SquadFamiliarRef => {
    const f = byId.get(id)
    // A Familiar whose file went away keeps its asks, with a plain face.
    return { id, name: f?.name ?? id, avatar: f?.avatar ?? { species: 'cat', color: 'stone' } }
  }
  return input.asks
    .filter((a) => a.state === 'open')
    .map((rec) => {
      const job = 'jobId' in rec.ask ? (jobs.get(rec.ask.jobId) ?? null) : null
      return {
        id: rec.id,
        ask: rec.ask,
        familiar: rec.familiar ? ref(rec.familiar) : null,
        spaceId: rec.ask.kind === 'route' ? rec.ask.spaceId : (job?.spaceId ?? null),
        label: askLabel(rec.ask),
        job: job
          ? {
              id: job.id,
              title: job.title,
              chatId: job.chatId,
              state: job.state,
              ...(job.cardId ? { cardId: job.cardId } : {})
            }
          : null,
        options: rec.ask.kind === 'route' ? rec.ask.options.map(ref) : [],
        ...(rec.error ? { error: rec.error } : {}),
        createdAt: rec.createdAt
      }
    })
}

export interface SquadSummaryInput {
  familiars: readonly Familiar[]
  /** Every job, oldest first. */
  jobs: readonly Job[]
  pauses: { squad: boolean; familiars: ReadonlySet<string> }
  /** When the squad was paused; null while it runs. */
  pausedSince: number | null
  allowance: { spentUsd: number; capUsd: number; resetsAt: number }
  /** 0–1, as the setting holds it. */
  quotaReserve: number
  /** The brand each Familiar's next job runs on; null when it runs on the chat default. */
  brandOf(familiar: Familiar): string | null
  /** The subscription meters read, by brand. */
  usage: ReadonlyMap<string, ProviderUsageSnapshot | null>
  timezone: string
  now: number
  /** The newest morning brief: the summary pins it while it is today's (U36). */
  brief?: SquadBrief | null
}

/**
 * Last-resort brand when a Familiar, the Squad default (`familiar.squad.defaultAgent`),
 * and `chat.defaultModel` all leave the brand unset (e.g. in isolated summary calls).
 * At runtime `SquadAllowance.brandFor()` resolves Familiar → Squad default → `chat.defaultModel`
 * before reaching this fallback, and `subscriptionBrands()` uses it only to pick a quota meter.
 */
export const DEFAULT_JOB_BRAND = 'claude'

/** The subscription brands the switched-on Familiars run on: the quota meter reads these. */
export function subscriptionBrands(
  familiars: readonly Familiar[],
  brandOf: (f: Familiar) => string | null
): string[] {
  const brands = familiars
    .filter((f) => f.on)
    .map((f) => brandOf(f) ?? DEFAULT_JOB_BRAND)
    .filter((b) => !API_BILLED_BRANDS.has(b as AgentBrand))
  return [...new Set(brands)]
}

/** The soonest schedule trigger of a switched-on Familiar: the Squad box's and the tray's. */
export function nextSchedule(
  familiars: readonly Familiar[],
  timezone: string,
  now: number
): SquadSummary['next'] {
  let next: SquadSummary['next'] = null
  for (const f of familiars) {
    if (!f.on) continue
    for (const t of f.triggers) {
      if (typeof t !== 'object') continue
      const rule = parseSquadSchedule(t.schedule)
      if (!rule) continue
      const at = nextWallSlot({ timezone, weekdays: rule.weekdays, times: [rule.time] }, now)
      if (at !== null && (!next || at < next.at)) next = { familiar: f.id, at }
    }
  }
  return next
}

/** The Hub's Squad box (U3, U18): the pause, the allowance, the busiest window, the next schedule. */
export function squadSummary(input: SquadSummaryInput): SquadSummary {
  const on = input.familiars.filter((f) => f.on)
  const brandOf = (f: Familiar): string => input.brandOf(f) ?? DEFAULT_JOB_BRAND
  const pending = input.jobs.filter((j) => j.state === 'queued' || j.state === 'parked')
  const pendingFor = (f: Familiar): boolean => pending.some((j) => j.familiar === f.id)

  const parked = pending.filter((j) => j.parkedBy === 'pause').length
  const paused = input.pauses.squad ? { since: input.pausedSince ?? input.now, parked } : null

  const { spentUsd, capUsd, resetsAt } = input.allowance
  const holding =
    spentUsd >= capUsd
      ? pending.filter((j) => {
          const f = on.find((x) => x.id === j.familiar)
          return !!f && !j.spendAllowed && API_BILLED_BRANDS.has(brandOf(f) as AgentBrand)
        }).length
      : 0

  // The busiest live window across the brands the squad runs on: the one that holds work first.
  let quota: SquadSummary['quota'] = null
  for (const brand of subscriptionBrands(on, input.brandOf)) {
    for (const w of input.usage.get(brand)?.windows ?? []) {
      if (w.resetsAt !== null && w.resetsAt <= input.now) continue
      if (quota && quota.percentUsed >= w.percentUsed) continue
      quota = {
        brand,
        label: w.subtitle ?? w.label,
        percentUsed: w.percentUsed,
        resetsAt: w.resetsAt,
        reservePercent: Math.round(input.quotaReserve * 100),
        waiting: []
      }
    }
  }
  if (quota && quota.percentUsed >= quota.reservePercent) {
    const brand = quota.brand
    // The host holds only a Familiar whose brand it knows, so the default brand holds no one.
    quota.waiting = on
      .filter((f) => input.brandOf(f) === brand && pendingFor(f))
      .filter((f) => !input.pauses.squad && !input.pauses.familiars.has(f.id))
      .map((f) => f.id)
  }

  const next = nextSchedule(input.familiars, input.timezone, input.now)

  // Today's only: yesterday's brief is stale by the time you read it.
  const brief =
    input.brief && localDay(new Date(input.brief.at)) === localDay(new Date(input.now))
      ? input.brief
      : null

  return { paused, allowance: { spentUsd, capUsd, resetsAt, holding }, quota, next, brief }
}
