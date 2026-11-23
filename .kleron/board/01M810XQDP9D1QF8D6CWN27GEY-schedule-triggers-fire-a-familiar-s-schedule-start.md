---
taskId: 01M810XQDP9D1QF8D6CWN27GEY
title: 'Schedule triggers fire: a Familiar''s `schedule:` starts its job at the slot'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
workstream: WS37
workstreamId: WS37-18
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: medium
order: 10
created: '2026-11-22T07:00:58.419Z'
updated: '2026-11-22T07:13:31.245Z'
---
[[spec-familiar-squad]] §2, §4, §12. `schedule` is a P1 trigger, but nothing fires it. Found during WS37-12: the Squad box shows "Next: Cid's schedule, tomorrow 08:00", and nothing runs at that time.

## Today
- `familiarFile.ts` parses and validates `- schedule: '<days> <HH:MM>'` with `parseSquadSchedule` (shared/familiar/squad.ts).
- The built-ins ship schedules: Vivi `mon 09:00` (weekly hygiene), Cid `weekdays 08:00` (the morning pass).
- `squadSummary` already computes the next slot with `nextWallSlot` (shared/familiar/wallClock.ts), in the system zone. Firing should use the same math so the box and the scheduler agree.
- The old engine's `src/main/familiar/scheduler.ts` is listed as "ported" in §11 and may be reusable.
- The only way to start a job by hand is the dev seam `squad:dev-start-job`, with the note "until the triggers land (WS37-2)".

## Do
- A switched-on Familiar's schedule slot starts a job through `SquadHost.startJob`, with `trigger: 'schedule'` and the Familiar's playbook section for that schedule as the job. It then goes through the usual caps, pause, quota and allowance (a paused squad parks it, it doesn't drop it).
- Fire once per slot, even across restarts and sleep. Record the last fired slot per Familiar and trigger in `squad.db`.
- Decide and record these in the spec:
  - **Which space** a schedule job runs in. Cid's pass spans the live spaces, and Vivi's hygiene is per repo.
  - **Missed slots** while the app was closed: run the most recent one on launch, or skip it.
- Retire `squad:dev-start-job`'s "until the triggers land" note if the message and schedule triggers cover it.

## Done when
- With a schedule a minute out, the job starts at the slot and its line lands in the Familiar's thread.
- A slot that fires while the squad is paused parks, then runs on resume. It doesn't run twice.
- A restart after the slot doesn't fire it again.
- The Squad box's "Next" matches the slot that actually fires.
