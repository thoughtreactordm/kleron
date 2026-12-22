// ProviderUsageService.ts — one poller for every brand's account-level usage.
import { recordDiagnostic } from '../../diagnostics/record'
import { homedir } from 'node:os'
import type { AgentBrand } from '@shared/adapters/types'
import { makeUsageSnapshot, type ProviderUsageSnapshot } from '@shared/providerUsage'
import type { SecretSettingKey } from '@shared/settings/secrets'
import type { ProviderUsageFetcher, UsageFetchContext } from './types'

export const POLL_INTERVAL_MS = 30 * 60 * 1000
export const IDLE_TIMEOUT_MS = 60 * 60 * 1000

const ACTIVITY_REFRESH_MIN_GAP_MS = 60 * 1000

interface BrandState {
  snapshot: ProviderUsageSnapshot | null
  inflight: Promise<ProviderUsageSnapshot> | null
  timer: ReturnType<typeof setInterval> | null

  trailing: ReturnType<typeof setTimeout> | null
  lastActivityAt: number
  lastFetchAt: number
}

export interface ProviderUsageServiceOptions {
  fetchers?: ProviderUsageFetcher[]

  now?: () => number
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
  fetch?: typeof globalThis.fetch
  getSecret?: (key: SecretSettingKey) => string
  publish?: (snapshot: ProviderUsageSnapshot) => void
  log?: (message: string) => void

  readCliLogin?: (brand: AgentBrand) => boolean
}

export class ProviderUsageService {
  private readonly fetchers = new Map<AgentBrand, ProviderUsageFetcher>()
  private readonly states = new Map<AgentBrand, BrandState>()

  private background = new Set<AgentBrand>()
  private readonly now: () => number
  private readonly ctxBase: Omit<UsageFetchContext, 'now' | 'log'>
  private readonly publish: (snapshot: ProviderUsageSnapshot) => void
  private readonly log: (message: string) => void
  private readonly readCliLogin: (brand: AgentBrand) => boolean

  constructor(options: ProviderUsageServiceOptions = {}) {
    this.now = options.now ?? Date.now
    this.publish = options.publish ?? (() => {})
    this.log =
      options.log ?? ((message) => recordDiagnostic({ level: 'info', tag: 'usage', msg: message }))
    this.readCliLogin = options.readCliLogin ?? (() => true)
    this.ctxBase = {
      env: options.env ?? process.env,
      homeDir: options.homeDir ?? homedir(),
      platform: options.platform ?? process.platform,
      fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
      getSecret: options.getSecret ?? (() => '')
    }
    for (const fetcher of options.fetchers ?? []) this.fetchers.set(fetcher.brand, fetcher)
  }

  brands(): AgentBrand[] {
    return [...this.fetchers.keys()]
  }

  async get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null> {
    if (!this.fetchers.has(brand)) return this.unmetered(brand)
    const state = this.state(brand)
    if (state.snapshot) return state.snapshot
    return this.refresh(brand)
  }

  getAll(): ProviderUsageSnapshot[] {
    const out: ProviderUsageSnapshot[] = []
    for (const [, state] of this.states) if (state.snapshot) out.push(state.snapshot)
    return out
  }

  acceptCodexAccount(snapshot: ProviderUsageSnapshot): void {
    if (this.readingOff('openai')) return
    this.state('openai').snapshot = snapshot
    this.publish(snapshot)
  }

  refresh(brand: AgentBrand): Promise<ProviderUsageSnapshot> {
    const fetcher = this.fetchers.get(brand)
    if (!fetcher) return Promise.resolve(this.unmetered(brand))
    const state = this.state(brand)
    if (this.readingOff(brand)) return Promise.resolve(this.publishReadingOff(brand, state))
    if (state.inflight) return state.inflight
    const ctx = this.context(brand)
    state.lastFetchAt = ctx.now
    const before = state.snapshot
    state.inflight = fetcher
      .fetch(ctx)
      .catch((err: unknown) =>
        makeUsageSnapshot(brand, {
          updatedAt: this.now(),
          error: err instanceof Error ? err.message : String(err)
        })
      )
      .then((snapshot) => {
        state.inflight = null
        if (brand === 'openai' && state.snapshot && state.snapshot !== before) return state.snapshot
        // Reading was turned off mid-fetch: its answer must not replace the off state.
        if (this.readingOff(brand)) return this.publishReadingOff(brand, state)

        // Keep the last good windows visible through a transient failure, but not through a sign-out or
        // a not-started account: those are real states the HUD has to show, not blips to paper over.
        const transient = snapshot.error && !snapshot.signedOut && !snapshot.notStarted
        const merged =
          transient && !snapshot.available && state.snapshot?.available
            ? { ...state.snapshot, error: snapshot.error, updatedAt: snapshot.updatedAt }
            : snapshot
        state.snapshot = merged
        this.publish(merged)
        return merged
      })
    return state.inflight
  }

  /**
   * Fetch again because the brand's inputs changed (its API key was set or cleared). Unlike
   * `refresh`, an in-flight fetch made with the old key is not reused: its answer would put the
   * stale sign-in state straight back.
   */
  refetch(brand: AgentBrand): Promise<ProviderUsageSnapshot> {
    const inflight = this.states.get(brand)?.inflight
    if (!inflight) return this.refresh(brand)
    return inflight.then(() => this.refresh(brand))
  }

  async probeSignIn(): Promise<void> {
    await Promise.all(
      [...this.fetchers.values()].map(async (fetcher) => {
        const state = this.state(fetcher.brand)
        if (this.readingOff(fetcher.brand)) {
          if (!state.snapshot?.readingOff) this.publishReadingOff(fetcher.brand, state)
          return
        }
        if (!fetcher.checkSignedOut) return
        if (state.snapshot || state.inflight) return
        const snapshot = await fetcher
          .checkSignedOut(this.context(fetcher.brand))
          .catch((err: unknown) => {
            this.log(`${fetcher.brand}: sign-in check failed: ${String(err)}`)
            return null
          })
        if (!snapshot || state.snapshot || state.inflight || this.readingOff(fetcher.brand)) return
        state.snapshot = snapshot
        this.publish(snapshot)
      })
    )
  }

  /**
   * Fetches at once unless one ran within the last minute. Activity inside that gap schedules one
   * trailing fetch, so a turn that finishes 20 s after it started still gets figures that include
   * it.
   */
  recordActivity(brand: AgentBrand): void {
    const fetcher = this.fetchers.get(brand)
    if (!fetcher) return
    const state = this.state(brand)
    if (this.readingOff(brand)) {
      if (!state.snapshot?.readingOff) this.publishReadingOff(brand, state)
      return
    }
    const now = this.now()
    state.lastActivityAt = now
    this.wake(brand, state)
    const minGap = fetcher.activityMinGapMs ?? ACTIVITY_REFRESH_MIN_GAP_MS
    const sinceFetch = now - state.lastFetchAt
    if (sinceFetch >= minGap) {
      void this.refresh(brand)
    } else if (sinceFetch > 0 && !state.trailing) {
      this.scheduleTrailing(brand, state, minGap, minGap - sinceFetch)
    }
  }

  private scheduleTrailing(
    brand: AgentBrand,
    state: BrandState,
    minGap: number,
    delay: number
  ): void {
    const fetchedAt = state.lastFetchAt
    state.trailing = setTimeout(() => {
      state.trailing = null
      if (this.readingOff(brand)) return
      if (state.lastFetchAt !== fetchedAt) {
        // A fetch since then (the poll, a manual refresh) already has figures that include the earlier
        // activity, and another now would break the gap. Activity after that fetch still needs one, a
        // gap after it.
        if (state.lastActivityAt > state.lastFetchAt) {
          this.scheduleTrailing(brand, state, minGap, minGap - (this.now() - state.lastFetchAt))
        }
        return
      }
      void this.refresh(brand)
    }, delay)
    state.trailing.unref?.()
  }

  setBackgroundBrands(brands: readonly AgentBrand[]): void {
    this.background = new Set(brands.filter((b) => this.fetchers.has(b)))
    for (const brand of this.background) {
      if (this.readingOff(brand)) continue
      const state = this.state(brand)
      this.wake(brand, state)
      if (this.now() - state.lastFetchAt >= this.backgroundGap(brand)) void this.refresh(brand)
    }
  }

  readCliLoginsChanged(): void {
    for (const [brand, fetcher] of this.fetchers) {
      if (!fetcher.readsCliLogin) continue
      const state = this.state(brand)
      if (this.readingOff(brand)) {
        if (state.snapshot?.readingOff) continue
        this.sleep(state)
        this.publishReadingOff(brand, state)
      } else if (state.snapshot?.readingOff) {
        state.snapshot = null
        if (this.background.has(brand)) this.wake(brand, state)
        void this.refresh(brand)
      }
    }
  }

  dispose(): void {
    for (const [, state] of this.states) this.sleep(state)
  }

  private sleep(state: BrandState): void {
    if (state.timer) clearInterval(state.timer)
    if (state.trailing) clearTimeout(state.trailing)
    state.timer = null
    state.trailing = null
  }

  private readingOff(brand: AgentBrand): boolean {
    return this.fetchers.get(brand)?.readsCliLogin === true && !this.readCliLogin(brand)
  }

  private publishReadingOff(brand: AgentBrand, state: BrandState): ProviderUsageSnapshot {
    const snapshot = makeUsageSnapshot(brand, { updatedAt: this.now(), readingOff: true })
    state.snapshot = snapshot
    this.publish(snapshot)
    return snapshot
  }

  private wake(brand: AgentBrand, state: BrandState): void {
    if (state.timer) return
    state.timer = setInterval(() => this.pollTick(brand), POLL_INTERVAL_MS)
    state.timer.unref?.()
  }

  private pollTick(brand: AgentBrand): void {
    const state = this.state(brand)
    if (this.readingOff(brand)) {
      this.sleep(state)
      return
    }
    const now = this.now()
    if (now - state.lastActivityAt <= IDLE_TIMEOUT_MS) {
      void this.refresh(brand)
      return
    }
    if (!this.background.has(brand)) {
      if (state.timer) clearInterval(state.timer)
      state.timer = null
      this.log(`${brand}: idle, poller sleeping`)
      return
    }

    if (now - state.lastFetchAt >= this.backgroundGap(brand)) void this.refresh(brand)
  }

  private backgroundGap(brand: AgentBrand): number {
    return this.fetchers.get(brand)?.backgroundMinGapMs ?? POLL_INTERVAL_MS
  }

  private context(brand: AgentBrand): UsageFetchContext {
    return { ...this.ctxBase, now: this.now(), log: (message) => this.log(`${brand}: ${message}`) }
  }

  private state(brand: AgentBrand): BrandState {
    let state = this.states.get(brand)
    if (!state) {
      state = {
        snapshot: null,
        inflight: null,
        timer: null,
        trailing: null,
        lastActivityAt: 0,
        lastFetchAt: 0
      }
      this.states.set(brand, state)
    }
    return state
  }

  private unmetered(brand: AgentBrand): ProviderUsageSnapshot {
    return makeUsageSnapshot(brand, { updatedAt: this.now(), available: true, unmetered: true })
  }
}
