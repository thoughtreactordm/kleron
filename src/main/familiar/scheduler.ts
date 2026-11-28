// familiar/scheduler.ts — the wall-clock scheduler (spec-familiar §5.4, D10,
// §13 Q2, §14.3). Sources (the brief, upkeep jobs, catalog refresh) register
// here; the host ticks it from its minute pump and on the OS `resume` and
// `unlock-screen` events. Due times are always compared with the stored
// `schedule_state`, never with elapsed timer time: JS timers stop while the
// machine sleeps. The same tick decides the keep-awake hold. Electron-free.
//
// The squad runs its own instance on `squad.db` (spec-familiar-squad §11), so
// the state it needs is the small store below, not the old FamiliarStore.

import { errorMessage } from '../../shared/errorStrategy'
import type {
  FamiliarNextRun,
  FamiliarSchedule,
  FamiliarScheduleKind,
  FamiliarScheduleOwner,
  FamiliarTopic
} from '../../shared/familiar/types'

/**
 * One schedule source's row: `schedule_state` (familiar 002_schedule_state.sql)
 * or `squad_schedules` (squad 006_squad_schedules.sql).
 */
export interface ScheduleState {
  sourceId: string
  label: string
  lastSlotAt: number | null
  lastFiredAt: number | null
  lastResult: string | null
  offerSlotAt: number | null
  offeredAt: number | null
  /** Paused from the Schedules list (027_schedule_pause.sql). */
  paused: boolean
}

export const emptyScheduleState = (sourceId: string): ScheduleState => ({
  sourceId,
  label: '',
  lastSlotAt: null,
  lastFiredAt: null,
  lastResult: null,
  offerSlotAt: null,
  offeredAt: null,
  paused: false
})

/** Where the scheduler keeps each source's last slot. */
export interface ScheduleStateStore {
  getScheduleState(sourceId: string): ScheduleState | null
  /** Insert or update a source's row; fields left out keep their value. */
  saveScheduleState(sourceId: string, patch: Partial<Omit<ScheduleState, 'sourceId'>>): void
  /** Mark every source so the slots it misses from now are skipped, not caught up. */
  markSchedulesOff(): void
}

export interface ScheduleSource {
  /** `brief`, `access:<id>:job:<jobId>`, `catalog`. */
  id: string
  /** For the tray and panel ("Brief", "Stale branches · kleron"). */
  label: string
  /** What it is, for the Schedules list (spec-familiar-p3 §4.3). */
  kind: FamiliarScheduleKind
  /** Unset is the host's own (the brief, catalog refresh). */
  owner?: FamiliarScheduleOwner
  /** The first slot strictly after `after`, already filtered by working hours and quiet periods. */
  nextDue(after: Date): Date | null
  /** Should be quick: queue the work and return. */
  fire(slot: Date, opts: { catchUp: boolean }): Promise<void>
  /** File a catch-up in the inbox (Run now / Skip) instead of running it. */
  offerCatchUp?: boolean
  /** False while the source's access or directive is paused; the slots it misses then are skipped. */
  active?(): boolean
  /** Resume from the Schedules list: rebase a one-slot source, so a slot passed while paused still fires. */
  onResume?(): void
}

/** Keep-awake inputs (D10, §5.9). */
export interface SchedulerKeepAwake {
  /** `familiar.keepAwake`. */
  enabled(): boolean
  /** Read on the tick: `on-ac` / `on-battery` are macOS and Windows only. */
  onBattery(): boolean
  activeRuns(): number
  /** `platform/keepAwake.holdAwake`: returns the release. */
  hold(reason: string): () => void
}

export interface SchedulerDeps {
  store: ScheduleStateStore
  now?: () => number
  keepAwake?: SchedulerKeepAwake
  /**
   * The next run moved (`status`), a catch-up offer came or went (`inbox`), or
   * a source fired or was paused (`schedules`).
   */
  onChange?: (topic: Extract<FamiliarTopic, 'status' | 'inbox' | 'schedules'>) => void
}

/**
 * A slot first seen this late fires as a catch-up even if it's the only one
 * missed: a sleep the OS didn't report with `resume`, or a late startup.
 */
const LATE_MS = 2 * 60_000

/** On battery, hold the machine awake when a slot is due this soon (D10). */
export const DUE_SOON_MS = 5 * 60_000

/** Linux sends `resume` twice; wakes this close together count once. */
const WAKE_DEDUPE_MS = 10_000

/** The most missed slots walked per source on one tick. */
const MAX_MISSED = 10_000

const HOLD_REASON = 'Familiar is on: scheduled and running work'

/** States whose missed slots are skipped, not caught up. */
const SKIP_RESULTS = new Set(['off', 'paused'])

const HOST_OWNER: FamiliarScheduleOwner = { kind: 'host' }

interface Upcoming {
  sourceId: string
  at: number
  label: string
}

type Check =
  | { kind: 'fire'; slot: number; catchUp: boolean; clearedOffer: boolean }
  | { kind: 'offered' }
  | null

export class Scheduler {
  private readonly sources = new Map<string, ScheduleSource>()
  private readonly now: () => number
  private ticking: Promise<void> | null = null
  private again = false
  private lastWake = -Infinity
  private release: (() => void) | null = null
  private upcoming: Upcoming[] = []
  private upcomingKey = ''
  private disposed = false

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Add a source; returns its unregister. Its first tick only records a baseline. */
  register(source: ScheduleSource): () => void {
    if (this.sources.has(source.id)) {
      throw new Error(`Schedule source "${source.id}" is already registered.`)
    }
    this.sources.set(source.id, source)
    this.refreshUpcoming()
    return () => {
      if (this.sources.get(source.id) !== source) return
      this.sources.delete(source.id)
      this.refreshUpcoming()
    }
  }

  /** Re-check every source. A call during a pass runs one more pass after it. */
  tick(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.ticking) {
      this.again = true
      return this.ticking
    }
    this.ticking = (async () => {
      try {
        do {
          this.again = false
          await this.pass()
        } while (this.again && !this.disposed)
      } finally {
        this.ticking = null
      }
    })()
    return this.ticking
  }

  /** The OS `resume` / `unlock-screen`: a tick, once per burst of events. */
  wake(): Promise<void> {
    const now = this.now()
    if (now - this.lastWake < WAKE_DEDUPE_MS) return this.ticking ?? Promise.resolve()
    this.lastWake = now
    return this.tick()
  }

  /** The soonest slot across active sources. */
  nextScheduled(): FamiliarNextRun | null {
    const first = this.upcoming[0]
    return first ? { at: first.at, label: first.label } : null
  }

  /** The soonest slot per project access, from `access:<id>:…` source ids. */
  nextByAccess(): Record<string, FamiliarNextRun> {
    const out: Record<string, FamiliarNextRun> = {}
    for (const u of this.upcoming) {
      const id = /^access:([^:]+):/.exec(u.sourceId)?.[1]
      if (id && !out[id]) out[id] = { at: u.at, label: u.label }
    }
    return out
  }

  get isHoldingAwake(): boolean {
    return this.release !== null
  }

  /** Re-decide the keep-awake hold now (a settings change), not at the next tick. */
  syncKeepAwake(): void {
    if (!this.disposed) this.holdIfNeeded(this.now())
  }

  /** The inbox's Run now: fire the offered catch-up. Throws when the source can't. */
  async runCatchUp(sourceId: string): Promise<void> {
    const state = this.deps.store.getScheduleState(sourceId)
    if (state?.offerSlotAt == null) throw new Error('That catch-up is no longer waiting.')
    const source = this.sources.get(sourceId)
    if (!source) throw new Error(`"${state.label}" is no longer scheduled. Skip it instead.`)
    this.deps.store.saveScheduleState(sourceId, { offerSlotAt: null, offeredAt: null })
    this.deps.onChange?.('inbox')
    const failed = await this.fire(source, state.offerSlotAt, true)
    if (failed) throw failed
  }

  /** The inbox's Skip: drop the offer. */
  skipCatchUp(sourceId: string): void {
    this.deps.store.saveScheduleState(sourceId, { offerSlotAt: null, offeredAt: null })
    this.deps.onChange?.('inbox')
  }

  // ── The Schedules list (spec-familiar-p3 P5, §4.3) ─────────────────────────

  /** Every registered source, soonest next slot first; `lastRequest` reads each one's newest request. */
  list(lastRequest: (sourceId: string) => string | null = () => null): FamiliarSchedule[] {
    const now = this.now()
    const rows = [...this.sources.values()].map((source): FamiliarSchedule => {
      const state = this.deps.store.getScheduleState(source.id)
      let nextAt: number | null = null
      let active = true
      try {
        active = source.active?.() ?? true
        nextAt = this.due(source, now)
      } catch (err) {
        console.error(`[familiar] schedule source ${source.id} failed its listing:`, err)
      }
      return {
        sourceId: source.id,
        label: source.label,
        kind: source.kind,
        owner: source.owner ?? HOST_OWNER,
        nextAt,
        lastFiredAt: state?.lastFiredAt ?? null,
        lastRequestId: lastRequest(source.id),
        paused: state?.paused ?? false,
        active
      }
    })
    return rows.sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity))
  }

  /** Stop a source firing until `resume`; the slots it misses meanwhile are skipped, not caught up. */
  pause(sourceId: string): void {
    const source = this.sourceOrThrow(sourceId)
    this.deps.store.saveScheduleState(sourceId, { label: source.label, paused: true })
    this.changed()
  }

  /** Let a paused source fire again from its next slot. */
  resume(sourceId: string): void {
    const source = this.sourceOrThrow(sourceId)
    this.deps.store.saveScheduleState(sourceId, { label: source.label, paused: false })
    source.onResume?.()
    this.changed()
    void this.tick()
  }

  /** Fire a source now, outside its cadence; its slots stay as they were. Throws what the fire threw. */
  async runNow(sourceId: string): Promise<void> {
    const failed = await this.fire(this.sourceOrThrow(sourceId), this.now(), false)
    if (failed) throw failed
  }

  private sourceOrThrow(sourceId: string): ScheduleSource {
    const source = this.sources.get(sourceId)
    if (!source) throw new Error('That schedule is gone. Reopen the Schedules list.')
    return source
  }

  private changed(): void {
    this.refreshUpcoming()
    this.deps.onChange?.('schedules')
  }

  /**
   * Stop: release the hold and drop every source. `off` (Familiar turned off)
   * marks each source so slots missed until it's back on are skipped; a quit
   * leaves them to catch up at the next startup (§13 Q2, D20).
   */
  dispose(reason: 'off' | 'quit'): void {
    if (this.disposed) return
    this.disposed = true
    this.setHold(false)
    this.sources.clear()
    this.upcoming = []
    if (reason === 'off') this.deps.store.markSchedulesOff()
  }

  // ── The pass ───────────────────────────────────────────────────────────────

  private async pass(): Promise<void> {
    const now = this.now()
    const fires: Promise<unknown>[] = []
    let inboxChanged = false
    for (const source of [...this.sources.values()]) {
      try {
        const check = this.check(source, now)
        if (check?.kind === 'offered') inboxChanged = true
        if (check?.kind === 'fire') {
          inboxChanged ||= check.clearedOffer
          fires.push(this.fire(source, check.slot, check.catchUp))
        }
      } catch (err) {
        console.error(`[familiar] schedule source ${source.id} failed its check:`, err)
      }
    }
    this.refreshUpcoming()
    this.holdIfNeeded(now)
    if (inboxChanged) this.deps.onChange?.('inbox')
    await Promise.all(fires)
  }

  /** Decide what a source does this tick, recording it before anything fires. */
  private check(source: ScheduleSource, now: number): Check {
    const { store } = this.deps
    const label = source.label
    const state = store.getScheduleState(source.id)
    if (state?.lastSlotAt == null) {
      // A new source starts from now: nothing before it registered is missed.
      store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'registered' })
      return null
    }
    if (state.paused || (source.active && !source.active())) {
      store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'paused' })
      return null
    }

    const first = this.due(source, state.lastSlotAt)
    const skipping = SKIP_RESULTS.has(state.lastResult ?? '')
    if (first === null || first > now) {
      // Back on, with nothing due: the skipped stretch is over.
      if (skipping)
        store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'skipped' })
      return null
    }
    if (skipping) {
      store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'skipped' })
      return null
    }

    // However many slots were missed, the source fires once, for the latest.
    let latest = first
    let missed = 1
    for (let n = this.due(source, latest); n !== null && n <= now; n = this.due(source, n)) {
      latest = n
      if (++missed >= MAX_MISSED) break
    }
    const catchUp = missed > 1 || now - latest > LATE_MS

    if (catchUp && source.offerCatchUp) {
      store.saveScheduleState(source.id, {
        label,
        lastSlotAt: latest,
        lastResult: 'offered',
        offerSlotAt: latest,
        offeredAt: now
      })
      return { kind: 'offered' }
    }
    // A slot that fires makes an older offer moot.
    const clearedOffer = state.offerSlotAt !== null
    store.saveScheduleState(source.id, {
      label,
      lastSlotAt: latest,
      lastResult: 'firing',
      offerSlotAt: null,
      offeredAt: null
    })
    return { kind: 'fire', slot: latest, catchUp, clearedOffer }
  }

  /** Fire a slot and record how it went. Resolves to the error, or null. */
  private async fire(source: ScheduleSource, slot: number, catchUp: boolean): Promise<unknown> {
    let failed: unknown = null
    try {
      await source.fire(new Date(slot), { catchUp })
    } catch (err) {
      failed = err
      console.error(`[familiar] schedule source ${source.id} failed to fire:`, err)
    }
    if (!this.disposed) {
      this.deps.store.saveScheduleState(source.id, {
        lastFiredAt: this.now(),
        lastResult: failed ? `error: ${errorMessage(failed)}` : 'ok'
      })
      this.deps.onChange?.('schedules')
    }
    return failed
  }

  private due(source: ScheduleSource, after: number): number | null {
    const at = source.nextDue(new Date(after))?.getTime()
    return at === undefined || Number.isNaN(at) ? null : at
  }

  /** Recompute each active source's next slot; tell the renderer when the list moved. */
  private refreshUpcoming(): void {
    const now = this.now()
    const list: Upcoming[] = []
    for (const source of this.sources.values()) {
      if (source.active && !source.active()) continue
      if (this.deps.store.getScheduleState(source.id)?.paused) continue
      try {
        const at = this.due(source, now)
        if (at !== null) list.push({ sourceId: source.id, at, label: source.label })
      } catch (err) {
        console.error(`[familiar] schedule source ${source.id} failed nextDue:`, err)
      }
    }
    list.sort((a, b) => a.at - b.at)
    this.upcoming = list
    const key = list.map((u) => `${u.sourceId}@${u.at}`).join('|')
    if (key === this.upcomingKey) return
    this.upcomingKey = key
    this.deps.onChange?.('status')
  }

  // ── Keep-awake (D10, §14.3) ────────────────────────────────────────────────

  private holdIfNeeded(now: number): void {
    const k = this.deps.keepAwake
    if (!k) return
    let want = false
    try {
      want =
        k.enabled() &&
        (!k.onBattery() ||
          k.activeRuns() > 0 ||
          (this.upcoming[0] !== undefined && this.upcoming[0].at - now <= DUE_SOON_MS))
    } catch (err) {
      console.error('[familiar] keep-awake check failed:', err)
    }
    this.setHold(want)
  }

  private setHold(want: boolean): void {
    if (want && !this.release) {
      this.release = this.deps.keepAwake?.hold(HOLD_REASON) ?? null
    } else if (!want && this.release) {
      const release = this.release
      this.release = null
      release()
    }
  }
}
