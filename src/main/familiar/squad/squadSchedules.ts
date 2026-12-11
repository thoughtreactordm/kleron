// familiar/squad/squadSchedules.ts — schedule triggers (spec-familiar-squad §2,
// §4, WS37-18). Each Familiar's `schedule:` is a source on the ported scheduler
// (`../scheduler.ts`), whose state lives in squad.db. The scheduler fires each
// slot once, across restarts and sleep. A slot queues one job per live space
// that takes them (not one switched off, nor a plain folder with no git repo)
// through `SquadHost.startJob`, which then goes through the usual caps, pause,
// quota and allowance. Orin's morning pass is the exception (WS37-26, U34): it
// queues one Hub job, the cross-space brief. Electron-free: the OS wake events
// come in from squadMain.

import {
  HUB_JOB_SPACE,
  parseSquadSchedule,
  scheduleKey,
  type Familiar,
  type FamiliarId,
  type Job,
  type SquadScheduleTrigger,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import { nextWallSlot, systemTimeZone } from '../../../shared/familiar/wallClock'
import { Scheduler, type ScheduleSource, type ScheduleStateStore } from '../scheduler'
import { isBriefSlot } from './crossSpaceBrief'
import type { StartJobInput } from './SquadHost'

export interface SquadSchedulesDeps {
  store: ScheduleStateStore
  squad(): SquadSnapshot
  /** The live spaces a slot's jobs run in, one each. */
  spaces(): string[]
  /**
   * Whether a slot's job runs in the space: not when you switched Familiars
   * off there, and not without a git repo, since every job cuts a worktree.
   */
  canRunJobs?(spaceId: string): Promise<boolean>
  startJob(input: StartJobInput): Promise<Job>
  /** Whether the squad or `familiar` is paused and should not fire schedules (SH3). */
  isPaused?(familiar: FamiliarId): boolean
  /** The zone slots are read in: the system's, as the Squad box's "Next" reads them. */
  timezone?: () => string
  now?: () => number
  /** The next slot moved, or a slot fired: the Squad box refetches. */
  onChange?: () => void
}

/** A schedule's source id: one per Familiar and schedule, so its last slot is its own. */
export const scheduleSourceId = (familiar: FamiliarId, schedule: string): string =>
  `squad:${familiar}:${scheduleKey(schedule)}`

export class SquadSchedules {
  private readonly scheduler: Scheduler
  private readonly registered = new Map<string, () => void>()

  constructor(private readonly deps: SquadSchedulesDeps) {
    this.scheduler = new Scheduler({
      store: deps.store,
      now: deps.now,
      onChange: () => deps.onChange?.()
    })
  }

  /**
   * Register the switched-on Familiars' schedules and drop the rest. A
   * Familiar switched off keeps its source, inactive, so the slots it misses
   * while off are skipped rather than caught up when it's back on.
   */
  sync(): void {
    const want = new Map<string, { familiar: FamiliarId; schedule: string }>()
    for (const f of this.deps.squad().familiars) {
      for (const t of f.triggers) {
        if (typeof t !== 'object' || !parseSquadSchedule(t.schedule)) continue
        want.set(scheduleSourceId(f.id, t.schedule), { familiar: f.id, schedule: t.schedule })
      }
    }
    for (const [id, off] of this.registered) {
      if (want.has(id)) continue
      off()
      this.registered.delete(id)
    }
    for (const [id, { familiar, schedule }] of want) {
      if (!this.registered.has(id)) {
        this.registered.set(id, this.scheduler.register(this.source(id, familiar, schedule)))
      }
    }
  }

  /** Check every schedule for a slot that's due (the pump, and the OS waking). */
  tick(): Promise<void> {
    return this.scheduler.tick()
  }

  /** The OS `resume` / `unlock-screen`. */
  wake(): Promise<void> {
    return this.scheduler.wake()
  }

  /**
   * Stop. `off` (Familiar switched off) skips the slots missed until it's back
   * on; `quit` leaves the latest missed one to run at the next launch.
   */
  dispose(reason: 'off' | 'quit'): void {
    this.scheduler.dispose(reason)
    this.registered.clear()
  }

  private familiar(id: FamiliarId): Familiar | null {
    return this.deps.squad().familiars.find((f) => f.id === id) ?? null
  }

  /** The Familiar's trigger for this schedule as its file reads now (its section may have changed). */
  private trigger(familiar: Familiar | null, key: string): SquadScheduleTrigger | null {
    for (const t of familiar?.triggers ?? []) {
      if (typeof t === 'object' && scheduleKey(t.schedule) === key) return t
    }
    return null
  }

  private source(id: string, familiarId: FamiliarId, schedule: string): ScheduleSource {
    const rule = parseSquadSchedule(schedule)!
    const key = scheduleKey(schedule)
    const timezone = this.deps.timezone ?? systemTimeZone
    return {
      id,
      label: `${this.familiar(familiarId)?.name ?? familiarId}'s schedule (${key})`,
      kind: 'upkeep',
      nextDue: (after) => {
        const at = nextWallSlot(
          { timezone: timezone(), weekdays: rule.weekdays, times: [rule.time] },
          after.getTime()
        )
        return at === null ? null : new Date(at)
      },
      active: () => {
        const f = this.familiar(familiarId)
        if (!f?.on || this.trigger(f, key) === null) return false
        return !this.deps.isPaused?.(familiarId)
      },
      fire: async (slot) => {
        const trigger = this.trigger(this.familiar(familiarId), key)
        if (!trigger) return
        // The brief covers every space from the Hub, cold ones too, so it needs none open.
        if (isBriefSlot(familiarId, trigger)) {
          await this.deps.startJob({
            familiar: familiarId,
            spaceId: HUB_JOB_SPACE,
            schedule: { trigger, slot: slot.getTime() }
          })
          return
        }
        const live = this.deps.spaces()
        if (!live.length) throw new Error('No space is open, so the slot had nowhere to run.')
        const canRun = this.deps.canRunJobs
        const spaces = canRun
          ? (await Promise.all(live.map(async (id) => ((await canRun(id)) ? id : null)))).filter(
              (id): id is string => id !== null
            )
          : live
        if (!spaces.length) {
          throw new Error(
            'Every open space is switched off or has no git repo, so the slot had nowhere to run.'
          )
        }
        const failed: string[] = []
        for (const spaceId of spaces) {
          try {
            await this.deps.startJob({
              familiar: familiarId,
              spaceId,
              schedule: { trigger, slot: slot.getTime() }
            })
          } catch (err) {
            // surfaced: collected into `failed`, thrown below as one error
            failed.push(`${spaceId}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        if (failed.length) throw new Error(`Couldn't queue the job in ${failed.join('; ')}`)
      }
    }
  }
}
