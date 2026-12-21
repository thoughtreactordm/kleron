// ProviderUsageService.ts — one poller for every brand's account-level usage.
//
// Holds a fetcher per brand (see ./types.ts), caches the last snapshot, and
// polls with the activity-aware cadence Nimbalyst settled on: nothing runs at
// startup; the first turn on a brand wakes its poller (immediate fetch, then
// every POLL_INTERVAL_MS); after IDLE_TIMEOUT_MS without activity the poller
// sleeps again. Brands in the background set (the bottom-bar readout) never
// sleep: they keep polling without chat activity, no more often than the
// fetcher's own background gap (Kiro spawns a CLI, so it checks rarely).
// Concurrent refreshes for a brand share one in-flight promise. Every fresh
// snapshot is handed to `publish` (main pushes it on `usage:update`).
//
// Fetchers that run a vendor CLI on its login (`readsCliLogin`) only run while
// `readCliLogin(brand)` says so (one switch per brand, on its page in Settings → Providers).
// Off, the service answers with a `readingOff` snapshot and never calls the
// fetcher: no credential reads, no requests.
//
// Pure by design: no Electron imports. providerUsageHost.ts wires the real
// fetchers, secrets, and window broadcast.

import { homedir } from 'node:os'
import type { AgentBrand } from '@shared/adapters/types'
import { makeUsageSnapshot, type ProviderUsageSnapshot } from '@shared/providerUsage'
import type { SecretSettingKey } from '@shared/settings/secrets'
import type { ProviderUsageFetcher, UsageFetchContext } from './types'

export const POLL_INTERVAL_MS = 30 * 60 * 1000
export const IDLE_TIMEOUT_MS = 60 * 60 * 1000
/** Refreshes triggered by activity are coalesced to at most one per this span. */
const ACTIVITY_REFRESH_MIN_GAP_MS = 60 * 1000

interface BrandState {
  snapshot: ProviderUsageSnapshot | null
  inflight: Promise<ProviderUsageSnapshot> | null
  timer: ReturnType<typeof setInterval> | null
  /** Trailing fetch for activity that landed inside the coalescing gap. */
  trailing: ReturnType<typeof setTimeout> | null
  lastActivityAt: number
  lastFetchAt: number
}

export interface ProviderUsageServiceOptions {
  fetchers?: ProviderUsageFetcher[]
  /** Overrides for tests; the host wires OS defaults. */
  now?: () => number
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
  fetch?: typeof globalThis.fetch
  getSecret?: (key: SecretSettingKey) => string
  publish?: (snapshot: ProviderUsageSnapshot) => void
  log?: (message: string) => void
  /** The brand's `usage.readLogin.*` switch: false stops its `readsCliLogin` fetcher. Default true. */
  readCliLogin?: (brand: AgentBrand) => boolean
}

export class ProviderUsageService {
  private readonly fetchers = new Map<AgentBrand, ProviderUsageFetcher>()
  private readonly states = new Map<AgentBrand, BrandState>()
  /** Brands whose pollers stay awake without activity (see setBackgroundBrands). */
  private background = new Set<AgentBrand>()
  private readonly now: () => number
  private readonly ctxBase: Omit<UsageFetchContext, 'now' | 'log'>
  private readonly publish: (snapshot: ProviderUsageSnapshot) => void
  private readonly log: (message: string) => void
  private readonly readCliLogin: (brand: AgentBrand) => boolean

  constructor(options: ProviderUsageServiceOptions = {}) {
    this.now = options.now ?? Date.now
    this.publish = options.publish ?? (() => {})
    this.log = options.log ?? ((message) => console.log(`[usage] ${message}`))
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

  /** Brands with a fetcher registered. Ollama is local and unmetered, so it never appears. */
  brands(): AgentBrand[] {
    return [...this.fetchers.keys()]
  }

  /** Last known snapshot for a brand, fetching once when nothing is cached. */
  async get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null> {
    if (!this.fetchers.has(brand)) return this.unmetered(brand)
    const state = this.state(brand)
    if (state.snapshot) return state.snapshot
    return this.refresh(brand)
  }

  /** Every cached snapshot (no fetching). */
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

  /** Fetch now, sharing an in-flight request when one is already running. */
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
        // Keep the last good windows visible through a transient failure, but
        // not through a sign-out or a not-started account: those are real states
        // the HUD has to show, not blips to paper over.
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
   * Fetch again because the brand's inputs changed (its API key was set or
   * cleared). Unlike `refresh`, an in-flight fetch made with the old key is not
   * reused: its answer would put the stale sign-in state straight back.
   */
  refetch(brand: AgentBrand): Promise<ProviderUsageSnapshot> {
    const inflight = this.states.get(brand)?.inflight
    if (!inflight) return this.refresh(brand)
    return inflight.then(() => this.refresh(brand))
  }

  /**
   * Startup sign-in check: for each brand with nothing cached, run its cheap
   * local `checkSignedOut` and publish the result when the brand is definitely
   * signed out. Never starts a poller, never hits the network, and never
   * replaces a snapshot a real fetch produced meanwhile.
   */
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
   * The user just used this brand (a turn started or ended): wake its poller.
   * Fetches immediately unless a fetch ran within the last minute (or the
   * fetcher's own gap), so a burst of turns costs one request. Activity inside
   * that gap, after the last fetch began, schedules one trailing fetch for when
   * the gap ends: a turn that finishes 20s after it started still gets figures
   * that include it, instead of waiting for the next turn or the 30-minute poll.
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

  /** Arm the trailing fetch against the latest fetch, due `delay` ms from now. */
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
        // A fetch since then (the poll, a manual refresh) already has figures
        // that include the earlier activity, and another now would break the
        // gap. Activity after that fetch still needs one, a gap after it.
        if (state.lastActivityAt > state.lastFetchAt) {
          this.scheduleTrailing(brand, state, minGap, minGap - (this.now() - state.lastFetchAt))
        }
        return
      }
      void this.refresh(brand)
    }, delay)
    state.trailing.unref?.()
  }

  /**
   * Keep these brands polling without chat activity, so the bottom bar always
   * has current figures. Replaces the previous set; pass [] to turn it off
   * (pollers then sleep on the normal idle rule). A brand fetches now unless
   * one ran within its background gap.
   */
  setBackgroundBrands(brands: readonly AgentBrand[]): void {
    this.background = new Set(brands.filter((b) => this.fetchers.has(b)))
    for (const brand of this.background) {
      if (this.readingOff(brand)) continue
      const state = this.state(brand)
      this.wake(brand, state)
      if (this.now() - state.lastFetchAt >= this.backgroundGap(brand)) void this.refresh(brand)
    }
  }

  /**
   * A brand's `usage.readLogin.*` switch may have changed. Turned off: stop
   * that brand's poller and publish the off state. Turned back on: fetch once,
   * and resume background polling where the bottom bar asked for it.
   */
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

  /** Stop every poller (app quit / tests). */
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

  /** Start the brand's poller if it is asleep. */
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
    // Idle but shown on the bottom bar: poll at the fetcher's background pace.
    if (now - state.lastFetchAt >= this.backgroundGap(brand)) void this.refresh(brand)
  }

  /** Minimum gap between background fetches; the poll interval unless the fetcher asks for more. */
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
