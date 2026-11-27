---
taskId: 01M35QJ5YNRN9K8003QDSKDJEM
title: 'cascade: consume RUNNING launch steps so background work actually resumes'
status: done
priority: high
labels:
  - antigravity
  - cascade
  - bug
workstream: WS21
workstreamId: WS21-8
dependsOn:
  - 01M35QHTJT496MYH0JHQ3GZ53N
effort: high
order: 38
created: '2026-09-22T23:35:05.933Z'
updated: '2026-11-27T15:50:40.227Z'
---
**Real background launches are never registered at all, so a parked turn never resumes.**

Confirmed live (session `47f00c38`, steps 1971 and 1977, documented in `PROTOCOL.md`): steps that hand work off to a background task stay `status: CORTEX_STEP_STATUS_RUNNING` **permanently**, on disk and on the wire. The server does not wait for them to reach `DONE` — it advances straight to the next `PLANNER_RESPONSE`.

Two places in `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts` assume otherwise:

1. `TERMINAL_STATUSES` (line 143) = `{DONE, ERROR, CANCELED, INVALID, CLEARED, INTERRUPTED}`. At line 1030 a non-terminal status breaks the batch, so the cursor never advances past the launch step and the later `SYSTEM_MESSAGE` carrying the result is never reached.
2. Launch detection sits inside `if (status === STATUS_DONE)` (line 666), so for a real launch it is unreachable regardless.

Net effect: `background_task_started` never fires, the task is never tracked in `entry.outstanding`, and the turn stalls silently.

## This is NOT "add RUNNING to TERMINAL_STATUSES"

The `RUNNING`-stops-the-batch rule is load-bearing — the comment at line 1030 explains that a step's presence is the server asserting liveness, which is what stops the watchdog nudging a slow step. Loosening the set breaks that.

Advance past a `RUNNING` step **only** when both hold:

- `toolCall.name` is `run_command` or `schedule` (relies on the gating from the blocking card), **and**
- the result payload matches the launch banner.

Every other `RUNNING` step must still break the batch exactly as today.

Because detection currently lives under `status === STATUS_DONE`, this is a control-flow change in `mapCascadeStepToEvents`, not a one-line set edit. Budget accordingly.

## Test

- `run_command` and `schedule` steps at `CORTEX_STEP_STATUS_RUNNING` with a launch banner → cursor advances, `tool_result` + `background_task_started` both emitted.
- A `RUNNING` step that is *not* a launch → still breaks the batch, watchdog behaviour unchanged.

## Note

Touches `AntigravityCascadeProtocol.ts` — coordinate with in-flight Linux discovery work.

## Resolution (2026-11-27)

Landed in `85b20b7d` (PR #104, 0.23.2). `isBackgroundLaunchStep` consumes RUNNING launch steps; other RUNNING steps still stop the batch, and `TERMINAL_STATUSES` is unchanged. Closed in the 2026-11-27 ticket hygiene pass.
