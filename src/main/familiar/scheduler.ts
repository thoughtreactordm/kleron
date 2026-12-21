// The wall-clock scheduler. Due times are compared with the stored state, never elapsed timer
// time: JS timers stop while the machine sleeps.
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { errorMessage } from '../../shared/errorStrategy'
import type {
  FamiliarNextRun,
  FamiliarSchedule,
  FamiliarScheduleKind,
  FamiliarScheduleOwner,
  FamiliarTopic
} from '../../shared/familiar/squad'

const scheduleFailures = createRepeatCollapser(10 * 60_000)

function recordScheduleFailure(r: Parameters<typeof recordDiagnostic>[0]): void {
  const key = `${r.msg}\u0000${String(r.data?.sourceId ?? '')}`
  const { report, repeats } = scheduleFailures(key, Date.now())
  if (!report) return
  recordDiagnostic(repeats ? { ...r, data: { ...r.data, repeats } } : r)
}

export interface ScheduleState {
  sourceId: string
  label: string
  lastSlotAt: number | null
  lastFiredAt: number | null
  lastResult: string | null
  offerSlotAt: number | null
  offeredAt: number | null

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

export interface ScheduleStateStore {
  getScheduleState(sourceId: string): ScheduleState | null

  saveScheduleState(sourceId: string, patch: Partial<Omit<ScheduleState, 'sourceId'>>): void

  markSchedulesOff(): void
}

export interface ScheduleSource {
  id: string

  label: string

  kind: FamiliarScheduleKind

  owner?: FamiliarScheduleOwner

  nextDue(after: Date): Date | null

  fire(slot: Date, opts: { catchUp: boolean }): Promise<void>

  offerCatchUp?: boolean

  active?(): boolean

  onResume?(): void
}

export interface SchedulerKeepAwake {
  enabled(): boolean

  /** Read on the tick: `on-ac` / `on-battery` are macOS and Windows only. */
  onBattery(): boolean
  activeRuns(): number

  hold(reason: string): () => void
}

export interface SchedulerDeps {
  store: ScheduleStateStore
  now?: () => number
  keepAwake?: SchedulerKeepAwake

  onChange?: (topic: Extract<FamiliarTopic, 'status' | 'inbox' | 'schedules'>) => void
}

/**
 * A slot first seen this late fires as a catch-up even if it's the only one missed: a sleep the
 * OS didn't report with `resume`, or a late startup.
 */
const LATE_MS = 2 * 60_000

export const DUE_SOON_MS = 5 * 60_000

/** Linux sends `resume` twice; wakes this close together count once. */
const WAKE_DEDUPE_MS = 10_000

const MAX_MISSED = 10_000

const HOLD_REASON = 'Familiar is on: scheduled and running work'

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

  wake(): Promise<void> {
    const now = this.now()
    if (now - this.lastWake < WAKE_DEDUPE_MS) return this.ticking ?? Promise.resolve()
    this.lastWake = now
    return this.tick()
  }

  nextScheduled(): FamiliarNextRun | null {
    const first = this.upcoming[0]
    return first ? { at: first.at, label: first.label } : null
  }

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

  syncKeepAwake(): void {
    if (!this.disposed) this.holdIfNeeded(this.now())
  }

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

  skipCatchUp(sourceId: string): void {
    this.deps.store.saveScheduleState(sourceId, { offerSlotAt: null, offeredAt: null })
    this.deps.onChange?.('inbox')
  }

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
        recordScheduleFailure({
          level: 'error',
          tag: 'familiar',
          msg: 'schedule source {sourceId} failed its listing',
          data: { sourceId: source.id, error: serializeError(err) }
        })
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

  pause(sourceId: string): void {
    const source = this.sourceOrThrow(sourceId)
    this.deps.store.saveScheduleState(sourceId, { label: source.label, paused: true })
    this.changed()
  }

  resume(sourceId: string): void {
    const source = this.sourceOrThrow(sourceId)
    this.deps.store.saveScheduleState(sourceId, { label: source.label, paused: false })
    source.onResume?.()
    this.changed()
    void this.tick()
  }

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
   * Stop: release the hold and drop every source. `off` (Familiar turned off) marks each source so
   * slots missed until it's back on are skipped; a quit leaves them to catch up at the next
   * startup.
   */
  dispose(reason: 'off' | 'quit'): void {
    if (this.disposed) return
    this.disposed = true
    this.setHold(false)
    this.sources.clear()
    this.upcoming = []
    if (reason === 'off') this.deps.store.markSchedulesOff()
  }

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
        recordScheduleFailure({
          level: 'error',
          tag: 'familiar',
          msg: 'schedule source {sourceId} failed its check',
          data: { sourceId: source.id, error: serializeError(err) }
        })
      }
    }
    this.refreshUpcoming()
    this.holdIfNeeded(now)
    if (inboxChanged) this.deps.onChange?.('inbox')
    await Promise.all(fires)
  }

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
      if (skipping)
        store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'skipped' })
      return null
    }
    if (skipping) {
      store.saveScheduleState(source.id, { label, lastSlotAt: now, lastResult: 'skipped' })
      return null
    }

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

  private async fire(source: ScheduleSource, slot: number, catchUp: boolean): Promise<unknown> {
    let failed: unknown = null
    try {
      await source.fire(new Date(slot), { catchUp })
    } catch (err) {
      failed = err
      recordScheduleFailure({
        level: 'error',
        tag: 'familiar',
        msg: 'schedule source {sourceId} failed to fire',
        data: { sourceId: source.id, error: serializeError(err) }
      })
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
        recordScheduleFailure({
          level: 'error',
          tag: 'familiar',
          msg: 'schedule source {sourceId} failed nextDue',
          data: { sourceId: source.id, error: serializeError(err) }
        })
      }
    }
    list.sort((a, b) => a.at - b.at)
    this.upcoming = list
    const key = list.map((u) => `${u.sourceId}@${u.at}`).join('|')
    if (key === this.upcomingKey) return
    this.upcomingKey = key
    this.deps.onChange?.('status')
  }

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
      recordScheduleFailure({
        level: 'error',
        tag: 'familiar',
        msg: 'keep-awake check failed',
        data: { error: serializeError(err) }
      })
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
