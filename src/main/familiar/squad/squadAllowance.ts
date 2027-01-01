// The SquadHost's allowance accounting and caps: weekly spend, the subscription quota reserve,
// and the first cap that holds a start. Electron-free.
import { recordDiagnostic } from '../../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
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

const quotaFailures = createRepeatCollapser(60_000)

export function weekStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

export function nextWeekStart(now: number): number {
  const d = new Date(weekStart(now))
  d.setDate(d.getDate() + 7)
  return d.getTime()
}

export type Block = { reason: string; park?: JobParkedBy; spend?: boolean }

export type Overspend = { spent: number; cap: number }

export class SquadAllowance {
  constructor(private readonly core: HostCore) {}

  private get deps(): HostCore['deps'] {
    return this.core.deps
  }

  spent(): Overspend | null {
    const cap = this.deps.caps().allowanceUsdPerWeek
    const spent = this.deps.store.paidSpendSince(weekStart(this.core.now()))
    return spent >= cap ? { spent, cap } : null
  }

  spentReason(over: Overspend): string {
    return `This week's $${over.cap} allowance is spent ($${over.spent.toFixed(2)})`
  }

  maySpend(job: Job): boolean {
    return !!job.spendAllowed || !this.spent()
  }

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

  async blockFor(job: Job): Promise<Block | null> {
    const squad = this.deps.squad()
    const familiar = squad.familiars.find((f) => f.id === job.familiar)
    if (!familiar) {
      return {
        reason: `${job.familiar} isn't in your Familiars list: its file is missing or broken`
      }
    }
    if (!familiar.on) return { reason: `${familiar.name} is switched off` }

    const paused = this.deps.store.pauses()
    if (paused.squad) return { reason: 'Familiars are paused', park: 'pause' }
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
    const paid = !!brand && API_BILLED_BRANDS.has(brand as AgentBrand)
    // A job parked by the allowance may owe it to Smart Routing's pick, which `brand` can't show.
    if (paid || job.parkedBy === 'allowance') {
      const over = job.spendAllowed ? null : this.spent()
      if (over) return { reason: this.spentReason(over), spend: true }
    }
    if (brand && !paid) {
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
      const { report, repeats } = quotaFailures(`start:${brand}`, Date.now())
      if (report) {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'quota reading failed; starting without the reserve check',
          data: { brand, ...(repeats ? { repeats } : {}), error: serializeError(err) }
        })
      }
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
          const { report, repeats } = quotaFailures(`summary:${brand}`, Date.now())
          if (!report) return
          recordDiagnostic({
            level: 'warn',
            tag: 'squad',
            msg: 'reading a quota failed',
            data: { brand, ...(repeats ? { repeats } : {}), error: serializeError(err) }
          })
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
