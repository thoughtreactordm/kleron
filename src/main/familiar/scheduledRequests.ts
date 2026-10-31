// familiar/scheduledRequests.ts — recurring and deferred requests
// (spec-familiar-p3 P3, P4, §4.2). Each `request` job on a directive's
// schedule is one scheduler source, `access:<id>:job:<jobId>` like
// an upkeep job's, and each deferred request still waiting is a one-slot
// source, `access:<id>:deferred:<id>`, that goes once it fires. Either way a
// fire opens a request through `RunEngine.openRequest`, so catch-up,
// keep-awake, quiet periods, the zone and DST all come from the scheduler.
// Electron-free.

import { nextWallSlot } from '../../shared/familiar/wallClock'
import {
  deferredSourceId,
  type DeferredRequest,
  type RequestJob,
  type RunScope
} from '../../shared/familiar/types'
import type { RunEngine } from './RunEngine'
import type { ScheduleSource, Scheduler } from './scheduler'
import { scopeStatus, type FamiliarStore } from './store'
import { oneLine } from './supervisor'
import { upkeepSourceId } from './upkeep/upkeep'

export interface ScheduledRequestsDeps {
  store: Pick<
    FamiliarStore,
    | 'listScopes'
    | 'getScope'
    | 'listPendingDeferred'
    | 'getDeferred'
    | 'getScheduleState'
    | 'saveScheduleState'
    | 'listRuns'
    | 'getCard'
  >
  scheduler: Pick<Scheduler, 'register'>
  engine: Pick<RunEngine, 'openRequest' | 'fireDeferred'>
}

/** The access and directive a job's schedule is on. */
interface JobScope {
  accessId: string
  directiveId: string
}

interface Registered {
  /** What the source was registered with; a change re-registers it. */
  signature: string
  off(): void
}

/** Slots a deferred request's source skips instead of firing: the scheduler's own `off`/`paused`. */
const SKIPPED = new Set(['off', 'paused', 'skipped'])

export class ScheduledRequests {
  private readonly sources = new Map<string, Registered>()
  private disposed = false

  constructor(private readonly deps: ScheduledRequestsDeps) {}

  /**
   * Register a source per request job and per deferred request still waiting,
   * and drop the ones that are gone. A disabled job, or one whose directive or
   * access isn't active, stays registered but inactive, so the slots it misses
   * are skipped. Call on start and whenever directives or deferred requests change.
   */
  sync(): void {
    if (this.disposed) return
    const wanted = new Map<string, { signature: string; source: () => ScheduleSource }>()
    // Any access's directives: a request needs no project, unlike an upkeep check.
    for (const { access, directive } of this.deps.store.listScopes()) {
      const schedule = directive.schedule
      if (!schedule) continue
      const scope: JobScope = { accessId: access.id, directiveId: directive.id }
      for (const job of schedule.jobs) {
        if (job.kind !== 'request') continue
        const id = upkeepSourceId(access.id, job.id)
        const label = `${oneLine(job.text, 60)} · ${directive.name}`
        const offerCatchUp = schedule.offerCatchUp
        wanted.set(id, {
          signature: JSON.stringify({ label, offerCatchUp }),
          source: () => this.jobSource(id, scope, job.id, label, offerCatchUp)
        })
      }
    }
    for (const d of this.deps.store.listPendingDeferred()) {
      const id = deferredSourceId(d)
      wanted.set(id, {
        signature: JSON.stringify({ at: d.at }),
        source: () => this.deferredSource(id, d)
      })
    }
    for (const [id, reg] of this.sources) {
      if (wanted.get(id)?.signature === reg.signature) continue
      reg.off()
      this.sources.delete(id)
    }
    for (const [id, { signature, source }] of wanted) {
      if (this.sources.has(id)) continue
      this.sources.set(id, { signature, off: this.deps.scheduler.register(source()) })
    }
  }

  dispose(): void {
    this.disposed = true
    for (const reg of this.sources.values()) reg.off()
    this.sources.clear()
  }

  // ── Recurring ─────────────────────────────────────────────────────────────

  /** A request job as the store has it now; null once it or its scope is gone. */
  private live(scope: JobScope, jobId: string): { work: RunScope; job: RequestJob } | null {
    const work = this.deps.store.getScope(scope.accessId, scope.directiveId)
    const job = work?.directive.schedule?.jobs.find(
      (j): j is RequestJob => j.id === jobId && j.kind === 'request'
    )
    return work && job ? { work, job } : null
  }

  private jobSource(
    id: string,
    scope: JobScope,
    jobId: string,
    label: string,
    offerCatchUp: boolean
  ): ScheduleSource {
    return {
      id,
      label,
      kind: 'request',
      owner: { kind: 'directive', ...scope, jobId },
      offerCatchUp,
      nextDue: (after) => {
        const live = this.live(scope, jobId)
        const schedule = live?.work.directive.schedule
        if (!live || !schedule) return null
        const at = nextWallSlot(
          {
            timezone: schedule.timezone,
            weekdays: live.job.weekdays,
            times: live.job.times,
            workingHours: schedule.workingHours,
            quietPeriods: schedule.quietPeriods
          },
          after.getTime()
        )
        return at === null ? null : new Date(at)
      },
      active: () => {
        const live = this.live(scope, jobId)
        return !!live && live.job.enabled && scopeStatus(live.work) === 'active'
      },
      fire: async (slot, { catchUp }) => {
        const live = this.live(scope, jobId)
        if (!live) throw new Error('This scheduled request is no longer on the directive.')
        // A spent cap holds the last fire's turn in the queue: it stands for this
        // slot too, so the request catches up once rather than piling up (§4.2).
        if (this.held(id, live.work.access.id)) return
        this.deps.engine.openRequest({
          source: 'schedule',
          text: live.job.text,
          directiveId: live.work.directive.id,
          context: live.job.pins,
          origin: {
            schedule: { sourceId: id, slotAt: slot.getTime(), ...(catchUp && { catchUp }) }
          }
        })
      }
    }
  }

  /** Whether an earlier fire of `sourceId` still has its first turn waiting to start. */
  private held(sourceId: string, accessId: string): boolean {
    const { store } = this.deps
    return store
      .listRuns({ accessId, states: ['queued'] })
      .some(
        (r) =>
          !!r.requestId &&
          store.getCard(r.requestId)?.request?.origin?.schedule?.sourceId === sourceId
      )
  }

  // ── Deferred ──────────────────────────────────────────────────────────────

  private deferredSource(id: string, d: DeferredRequest): ScheduleSource {
    const { store } = this.deps
    const label = oneLine(d.text, 60)
    // Its slot counts from when it was asked for, not from when this source
    // first registered, and one that came due while Familiar was off still
    // fires once, as a catch-up, when it's back (open question 5).
    const rebase = (): void =>
      store.saveScheduleState(id, {
        label,
        lastSlotAt: Math.min(d.createdAt, d.at - 1),
        lastResult: 'registered'
      })
    const state = store.getScheduleState(id)
    if (state?.lastSlotAt == null || SKIPPED.has(state.lastResult ?? '')) rebase()
    return {
      id,
      label,
      kind: 'deferred',
      owner: {
        kind: 'directive',
        accessId: d.accessId,
        directiveId: d.directiveId,
        requestId: d.requestId
      },
      nextDue: (after) => (after.getTime() < d.at ? new Date(d.at) : null),
      // Always fires, even with its directive gone, so its card says what became of it.
      active: () => store.getDeferred(d.id)?.firedAt == null,
      // Resumed after its time, it starts at once rather than never.
      onResume: rebase,
      fire: async (slot, { catchUp }) => {
        this.deps.engine.fireDeferred(d.id, { slotAt: slot.getTime(), sourceId: id, catchUp })
        this.sync()
      }
    }
  }
}
