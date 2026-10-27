---
taskId: 01M5X231AV9F419QJ41X9NPMTC
title: >-
  Scheduler: wall-clock schedule sources, catch-up, keep-awake hold and the
  mandate Schedule section
status: in-review
priority: high
labels:
  - familiar
  - architecture
workstream: WS31
workstreamId: WS31-18
dependsOn:
  - 01M5X225KP30M1JD4H6FBZGBVN
  - 01M5X22H7TNDZVNCMRVX6A1HJ7
effort: high
order: 34
created: '2026-10-26T21:32:59.609Z'
updated: '2026-10-27T01:27:58.457Z'
---
**Goal:** Let Familiar start work by schedule and survive sleep. Build the engine once, so that the brief (WS31-19), upkeep (WS31-20) and catalog refresh (WS31-22) each just register a source. Spec: [[spec-familiar]] D5, D10, D20, §5.4, §14.3, §13 Q2, Krew D49 and D51.

### Data shapes (frontload these first)
```ts
// src/main/familiar/scheduler.ts
interface ScheduleSource {
  id: string                                   // 'brief', 'mandate:<id>:job:<jobId>', 'catalog'
  label: string                                // for the tray and panel ("Brief", "Stale branches · kleron")
  nextDue(after: Date): Date | null            // wall-clock, already filtered by working hours and quiet periods
  fire(slot: Date, opts: { catchUp: boolean }): Promise<void>
  offerCatchUp?: boolean                       // file an inbox item instead of auto-running
}

// src/shared/familiar/types.ts: MandateSchedule replaces the single `times` with jobs
interface ScheduledJob { id: string; kind: 'upkeep'; templateId: string; weekdays: Weekday[]; times: string[] /* 'HH:MM' */; enabled: boolean }
interface MandateSchedule { timezone: string /* IANA */; workingHours; quietPeriods; offerCatchUp: boolean; jobs: ScheduledJob[] }
```
Migrate any stored `MandateSchedule` (P1 never wrote `times` from the UI, but rows may hold the default).

### Scope
- **Tick:** one wall-clock check per minute, driven from the host's existing 60 s pump (`FamiliarHost.ts`), not a second interval. Also re-check on `powerMonitor` `resume` and `unlock-screen`. Linux fires each event twice, so dedupe. Always compare wall-clock due times with stored state, never elapsed monotonic time (§14.3).
- **Store:** migration `002_*.sql` adds `schedule_state(source_id, last_slot_at, last_fired_at, last_result)`.
- **Timezones and DST:** slots are local wall time plus an IANA zone, computed in that zone with `Intl`. Don't add a date library unless one is already a dependency. A spring-forward gap fires at the next valid minute; a fall-back repeat fires once.
- **Working hours and quiet periods** filter scheduled slots only (Krew D51).
- **Catch-up (Q2):** after `resume` or at startup, a source with one or more missed slots fires once with `catchUp: true`, however many it missed. A source with `offerCatchUp` files an inbox item (Run now / Skip) instead. Slots missed while Familiar was off or the mandate was paused are skipped, not caught up.
- **Keep-awake (D10, §14.3):** on each tick, hold awake when `familiar.keepAwake` is on, Familiar is on, and any of these is true:
  - the machine is on AC (`powerMonitor.isOnBatteryPower()`, read on the tick because `on-ac` / `on-battery` are macOS and Windows only)
  - a run is active
  - a slot is due within 5 minutes

  Call `holdAwake` (WS31-16) when the answer turns yes, and release when it turns no. New setting `familiar.keepAwake`, default `true`, `tier: 'ungated' // sub-setting of familiar.enabled`, wired into `SettingsFamiliar.vue`.
- **Next run:** `FamiliarStatus.nextScheduled: { at, label } | null`. Show it as the tray menu's "Next run" line (WS31-17), and per mandate in the Mandates tab.
- **Mandate form:** a Schedule section for timezone (defaults to the system zone), working hours, quiet periods and offer-catch-up, using Nuxt UI form controls. `MandateInput` gains `schedule`, and changing it clears `approvedAt` (existing rule). The jobs list is edited in WS31-20.
- No source registers here except in tests. `trigger: 'schedule'` runs are created by WS31-20.

### Verify
- Fake-clock unit tests:
  - weekday and time slots
  - working hours and quiet periods
  - DST in both directions in a non-UTC zone
  - many missed slots merging into one catch-up
  - a double `resume` firing once
  - `offerCatchUp` filing an inbox item
  - keep-awake hold and release transitions
- Linux: register a test source due in 2 minutes, `systemctl suspend` across it, and see exactly one catch-up on resume.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
