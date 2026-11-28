// familiar/scheduleStateTable.ts — the scheduler's per-source rows over a
// table shaped like familiar 002_schedule_state.sql (+ 027's `paused`). The old
// FamiliarStore keeps them in `schedule_state`, the squad in `squad_schedules`
// on squad.db, so the old engine can go without taking the squad's with it.

import { emptyScheduleState, type ScheduleState, type ScheduleStateStore } from './scheduler'

/** The slice of better-sqlite3 it uses (node:sqlite matches it). */
interface Db {
  prepare(sql: string): {
    run(...params: unknown[]): unknown
    get(...params: unknown[]): unknown
  }
}

type Row = Record<string, unknown>

const num = (v: unknown): number | null => (v == null ? null : Number(v))

function toScheduleState(r: Row): ScheduleState {
  return {
    sourceId: String(r.source_id),
    label: String(r.label),
    lastSlotAt: num(r.last_slot_at),
    lastFiredAt: num(r.last_fired_at),
    lastResult: r.last_result == null ? null : String(r.last_result),
    offerSlotAt: num(r.offer_slot_at),
    offeredAt: num(r.offered_at),
    paused: Number(r.paused ?? 0) === 1
  }
}

export function scheduleStateTable(
  db: Db,
  table: 'schedule_state' | 'squad_schedules'
): ScheduleStateStore {
  const get = (sourceId: string): ScheduleState | null => {
    const r = db.prepare(`SELECT * FROM ${table} WHERE source_id = ?`).get(sourceId) as
      | Row
      | undefined
    return r ? toScheduleState(r) : null
  }
  return {
    getScheduleState: get,
    saveScheduleState(sourceId, patch) {
      const next = { ...emptyScheduleState(sourceId), ...get(sourceId), ...patch }
      db.prepare(
        `INSERT INTO ${table} (
          source_id, label, last_slot_at, last_fired_at, last_result, offer_slot_at, offered_at,
          paused
        ) VALUES (
          @source_id, @label, @last_slot_at, @last_fired_at, @last_result, @offer_slot_at, @offered_at,
          @paused
        )
        ON CONFLICT (source_id) DO UPDATE SET
          label = excluded.label, last_slot_at = excluded.last_slot_at,
          last_fired_at = excluded.last_fired_at, last_result = excluded.last_result,
          offer_slot_at = excluded.offer_slot_at, offered_at = excluded.offered_at,
          paused = excluded.paused`
      ).run({
        source_id: sourceId,
        label: next.label,
        last_slot_at: next.lastSlotAt,
        last_fired_at: next.lastFiredAt,
        last_result: next.lastResult,
        offer_slot_at: next.offerSlotAt,
        offered_at: next.offeredAt,
        paused: next.paused ? 1 : 0
      })
    },
    markSchedulesOff() {
      db.prepare(`UPDATE ${table} SET last_result = 'off'`).run()
    }
  }
}
