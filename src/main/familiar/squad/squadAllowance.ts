// familiar/squad/squadAllowance.ts — the SquadHost's allowance accounting and
// caps (spec-familiar-squad §5, R7, R26, U18): the weekly allowance paid jobs
// spend, the subscription quota reserve, and the first cap that holds a start.
// Also the Hub Squad box's summary, which reads the same meters. Electron-free.

import type { AgentBrand } from '../../../shared/adapters/types'
import type { ProviderUsageSnapshot } from '../../../shared/providerUsage'
import {
  API_BILLED_BRANDS,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobParkedBy
} from '../../../shared/familiar/squad'
import type { SquadSummary } from '../../../shared/familiar/squadThread'
import { systemTimeZone } from '../../../shared/familiar/wallClock'
import { squadSummary, subscriptionBrands } from './squadStatus'
import { parseFamiliarAgent, type HostCore } from './squadHostTypes'

/** Monday 00:00 local time of the week holding `now`: where the weekly allowance resets. */
export function weekStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

/** Monday 00:00 local time of the week after `now`'s: where this week's allowance resets. */
export function nextWeekStart(now: number): number {
  const d = new Date(weekStart(now))
  d.setDate(d.getDate() + 7)
  return d.getTime()
}

/** Why a job can't start now: it waits queued, or parks when paused. `spend`: the allowance holds it. */
export type Block = { reason: string; park?: JobParkedBy; spend?: boolean }

/** This week's spend over the allowance. */
export type Overspend = { spent: number; cap: number }

export class SquadAllowance {
  constructor(private readonly core: HostCore) {}

  private get deps(): HostCore['deps'] {
    return this.core.deps
  }

  /** This week's allowance, when it is spent; null while some is left. */
  spent(): Overspend | null {
    const cap = this.deps.caps().allowanceUsdPerWeek
    const spent = this.deps.store.paidSpendSince(weekStart(this.core.now()))
    return spent >= cap ? { spent, cap } : null
  }

  spentReason(over: Overspend): string {
    return `This week's $${over.cap} allowance is spent ($${over.spent.toFixed(2)})`
  }

  /** Whether `job` may make a paid call now: some allowance is left, or you allowed it once. */
  maySpend(job: Job): boolean {
    return !!job.spendAllowed || !this.spent()
  }

  /**
   * The brand a Familiar's next job runs on: the one its file names, else the
   * Squad default (`familiar.squad.defaultAgent`), else `chat.defaultModel`,
   * else the one its last job ran on. Always known before its first run when
   * defaults are wired (SH5).
   */
  brandFor(familiar: Familiar): string | null {
    const named = parseFamiliarAgent(familiar.agent).brand
    if (named) return named
    const defaults = this.deps.defaults?.()
    const squadBrand = parseFamiliarAgent(defaults?.defaultAgent).brand
    if (squadBrand) return squadBrand
    const chatBrand = parseFamiliarAgent(defaults?.chatDefaultModel).brand
    if (chatBrand) return chatBrand
    const last = this.deps.store
      .listJobs()
      .filter((j) => j.familiar === familiar.id && j.brand)
      .pop()
    return last?.brand ?? null
  }

  brandForId(id: FamiliarId): string | null {
    const familiar = this.deps.squad().familiars.find((f) => f.id === id)
    return familiar ? this.brandFor(familiar) : null
  }

  /** The first cap that holds `job`, or null when it may start (§5, R7, R26). */
  async blockFor(job: Job): Promise<Block | null> {
    const squad = this.deps.squad()
    const familiar = squad.familiars.find((f) => f.id === job.familiar)
    if (!familiar) {
      return { reason: `${job.familiar} isn't in the squad: its file is missing or broken` }
    }
    if (!familiar.on) return { reason: `${familiar.name} is switched off` }

    const paused = this.deps.store.pauses()
    if (paused.squad) return { reason: 'The squad is paused', park: 'pause' }
    if (paused.familiars.has(familiar.id)) {
      return { reason: `${familiar.name} is paused`, park: 'pause' }
    }

    const caps = this.deps.caps()
    const on = squad.familiars.filter((f) => f.on)
    if (on.indexOf(familiar) >= caps.maxDomains) {
      return {
        reason: `Over the ${caps.maxDomains}-domain cap: switch a Familiar off first`
      }
    }

    const running = this.deps.store.listJobs(['running'])
    if (running.some((j) => j.familiar === familiar.id)) {
      return { reason: `${familiar.name} is already working a job` }
    }
    if (running.length >= caps.maxConcurrent) {
      return { reason: `${caps.maxConcurrent} jobs are already running (the cap)` }
    }

    const brand = parseFamiliarAgent(job.agent).brand ?? this.brandFor(familiar)
    if (brand && API_BILLED_BRANDS.has(brand as AgentBrand)) {
      // Allow once lets this one job past it (U18).
      const over = job.spendAllowed ? null : this.spent()
      if (over) return { reason: this.spentReason(over), spend: true }
    } else if (brand) {
      const quota = await this.quotaBlock(brand as AgentBrand, caps.quotaReserve)
      if (quota) return { reason: quota }
    }
    return null
  }

  /** Wait while a subscription window is past the reserve. An unreadable meter doesn't hold work. */
  private async quotaBlock(brand: AgentBrand, reserve: number): Promise<string | null> {
    if (!this.deps.usage) return null
    let snapshot: ProviderUsageSnapshot | null
    try {
      snapshot = await this.deps.usage.get(brand)
    } catch (err) {
      console.warn('[squad] quota reading failed; starting without the reserve check', err)
      return null
    }
    const at = reserve * 100
    const now = this.core.now()
    const hot = snapshot?.windows.find(
      (w) => w.percentUsed >= at && (w.resetsAt === null || w.resetsAt > now)
    )
    return hot
      ? `Waiting for ${brand} quota: ${hot.label} is at ${Math.round(hot.percentUsed)}% ` +
          `(the reserve starts at ${Math.round(at)}%)`
      : null
  }

  /**
   * The Hub's Squad box (U3, U18): the pause, this week's allowance, the
   * busiest subscription window and the next schedule. An unreadable meter
   * leaves the quota out, as it doesn't hold work either.
   */
  async summary(familiars: readonly Familiar[]): Promise<SquadSummary> {
    const now = this.core.now()
    const caps = this.deps.caps()
    const brandOf = (f: Familiar): string | null => this.brandFor(f)
    const usage = new Map<string, ProviderUsageSnapshot | null>()
    await Promise.all(
      subscriptionBrands(familiars, brandOf).map(async (brand) => {
        try {
          usage.set(brand, (await this.deps.usage?.get(brand as AgentBrand)) ?? null)
        } catch (err) {
          console.warn(`[squad] reading the ${brand} quota failed:`, err)
        }
      })
    )
    const since = weekStart(now)
    return squadSummary({
      familiars,
      jobs: this.deps.store.listJobs(),
      pauses: this.deps.store.pauses(),
      pausedSince: this.deps.store.pausedAt(),
      allowance: {
        spentUsd: this.deps.store.paidSpendSince(since),
        capUsd: caps.allowanceUsdPerWeek,
        resetsAt: nextWeekStart(now)
      },
      quotaReserve: caps.quotaReserve,
      brandOf,
      usage,
      timezone: systemTimeZone(),
      now,
      brief: this.deps.store.latestBrief()
    })
  }
}
