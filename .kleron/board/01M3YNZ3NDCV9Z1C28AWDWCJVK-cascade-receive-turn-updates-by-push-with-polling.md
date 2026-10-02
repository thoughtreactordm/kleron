---
taskId: 01M3YNZ3NDCV9Z1C28AWDWCJVK
title: 'cascade: receive turn updates by push, with polling as the fallback'
status: backlog
priority: medium
labels:
  - antigravity
  - cascade
  - performance
workstream: WS21
workstreamId: WS21-30
dependsOn:
  - 01M3YNZ3N7AJPSV7GPH9Z3NRJV
  - 01M3YNZ3NERWW8N6AATXCKNCGA
effort: high
order: 139
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T18:05:00.000Z'
---
**We poll `GetCascadeTrajectorySteps` about twice a second, every turn, then guess at stalls with a 90-second watchdog that nudges the model. The language server can push updates instead.**

`StreamAgentStateUpdates` (`language_server.proto:3251` in the [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas)) is a server stream. Each `AgentStateUpdate` can carry:

- `main_trajectory_update.steps_update`: changed steps with their indices
- `waiting_steps`: steps waiting on the user, with their index
- `background_tasks_update`
- `cost_summary`: conversation and turn cost and token totals
- the run status and `fully_idle`

## How avenor does it

[avenor](https://github.com/sdougbrown/avenor) runs this in production against `agy` 1.1.5 to 1.1.7 (`rpc_stream.go`, `trajectory.go`):

- **Seed.** Read a snapshot with `GetCascadeTrajectorySteps`, then open the stream.
- **Gate the first send.** Wait until the stream reports idle, send `SendUserCascadeMessage`, and only then release events. This stops the send racing the stream start (`ReleaseAfterReady`).
- **Recover.** If the stream drops, read a snapshot, merge it, and reopen the stream, up to 3 times. The server keeps generating while the stream is down. It doesn't replay frames on reconnect, so merging is required.
- **Deduplicate.** Each step is keyed by trajectory and index, with a hash of its content; unchanged steps are dropped. Tool events get ids derived from the trajectory, the step and the tool call (`stableTrajectoryEventID`), so cards stay stable across reconnects.
- **Stream text safely.** Emit only the new suffix of a planner response. If earlier text is rewritten, emit an explicit correction instead of garbled output (`mapPlanner`).

## Work

- Add a stream client next to the unary one in `AntigravityServerManager`, using the framing WS21-24 row E1 finds works with the CSRF token.
- Follow avenor's seed, gate, recover, deduplicate and suffix-only pattern above.
- Fall back to today's polling when the stream isn't available, and record which mode each session uses.
- Stream live text while a planner step is `GENERATING`. omnigent diffs the growing `plannerResponse.modifiedResponse` ([design doc](https://github.com/omnigent-ai/omnigent/blob/main/docs/antigravity-native-rpc-core-design.md)).
- Retire the stall watchdog's nudges on streamed sessions, so they don't nudge a model that's still working.
- Feed `cost_summary` to the "Antigravity ctx from the language server" card (`01M3JHDCYVD0NE4TR49SF4JSYP`).

## Test

Use the WS21-31 replay harness:
- a stream that drops mid-turn recovers with no duplicate or missing cards
- a rewritten planner text produces a correction, not doubled text
- a stream that never opens falls back to polling

Live: a long turn with tool calls and a background task looks the same as with polling, but text arrives as it's generated.

## Experience modes

All modes: live text and step updates are core chat behaviour. If thinking is shown, it follows the existing thinking-display setting rather than a new per-mode gate.
