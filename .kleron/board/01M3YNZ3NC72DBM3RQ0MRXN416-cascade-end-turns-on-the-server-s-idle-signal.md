---
taskId: 01M3YNZ3NC72DBM3RQ0MRXN416
title: "cascade: end turns on the server's idle signal"
status: backlog
priority: medium
labels:
  - antigravity
  - cascade
workstream: WS21
workstreamId: WS21-29
dependsOn:
  - 01M3YNZ3N7AJPSV7GPH9Z3NRJV
effort: high
order: 138
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:08:13.232Z'
---
**We decide a turn is over by reading the steps: a planner response with no tool calls, a `FINISH`, or a stop reason. Background work makes that guess unreliable. That's the root of WS21-7, WS21-8 and the parked-turn logic. The server reports whether a conversation is idle, so use that instead.**

avenor ends a turn when three things hold ([`trajectory.go`](https://github.com/sdougbrown/avenor/blob/main/internal/runtime/agy/trajectory.go), `ApplyStream`):

- the run status is `CASCADE_RUN_STATUS_IDLE`
- `fully_idle` is true
- the turn has made some progress since it started, so an initial idle state doesn't end it straight away

The same stream carries `background_tasks_update`, with structured background-task state. Each step also has `task_details`. Both are in the [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas). That could replace the launch-banner matching in `detectBackgroundTaskLaunch`.

## Work

- Depending on WS21-24 row E2, read the idle signal from a unary RPC, or from the stream once WS21-30 lands.
- End a turn when the server reports idle and fully idle after progress. Keep the step-based checks only as a fallback for servers that don't report idle.
- Track background tasks from `background_tasks_update` or `task_details` where available, and park and resume the turn on those.
- If this works, revisit WS21-7 and WS21-8. Banner matching may become a fallback rather than the main path.

## Test

- Unit: a turn with a background `run_command` stays open while the server reports a running task, and ends when it reports fully idle.
- Unit: an initial idle state before any progress doesn't end the turn.
- Live: run a turn that launches a background task and a subagent; it ends exactly once, after both finish.
