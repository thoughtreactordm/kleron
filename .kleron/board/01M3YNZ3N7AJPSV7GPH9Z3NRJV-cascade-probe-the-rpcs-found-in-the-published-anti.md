---
taskId: 01M3YNZ3N7AJPSV7GPH9Z3NRJV
title: 'cascade: probe the RPCs found in the published Antigravity schemas'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - testing
  - spike
workstream: WS21
workstreamId: WS21-24
dependsOn:
  - 01M3AXP0W0YRYSBTRRK5P4WRM1
effort: medium
order: 133
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:50:00.000Z'
---
**The language server has RPCs we have never called that could replace our polling, our turn-end guesswork and our partial Stop. Before building on any of them, confirm how they behave on the servers we actually attach to.**

The source is the published proto set at [jkfujinami/antigravity-grpc-schemas](https://github.com/jkfujinami/antigravity-grpc-schemas). It was extracted from Antigravity v2.1.1 (language server build 930583198, 2026-06-12). Two other projects drive the same API: [sdougbrown/avenor](https://github.com/sdougbrown/avenor) in Go and [omnigent-ai/omnigent](https://github.com/omnigent-ai/omnigent) in Python. avenor runs `StreamAgentStateUpdates` live against `agy` 1.1.5 to 1.1.7.

This card adds a battery section to the WS21-14 harness. Every answer goes into `PROTOCOL.md` tagged `[LIVE yyyy-mm-dd]`, and each one unblocks a follow-up card.

## Battery (section E of the WS21-14 harness)

| # | Question | Unblocks |
|---|---|---|
| E1 | Does the IDE hub's language server serve `StreamAgentStateUpdates` (`language_server.proto:3251`) over our current connection, Connect JSON with the CSRF token? avenor uses binary gRPC-web against `agy`'s own server and sends no token. Record the content type, framing and first frames | WS21-30 |
| E2 | Are `CASCADE_RUN_STATUS_IDLE` (`cortex.proto:188`) and `fully_idle` available from any unary RPC, or only from the stream? | WS21-29 |
| E3 | How long can a `WAITING` permission step wait before the server times it out? Does it then retry with a new `WAITING` step at a higher index (omnigent's finding)? Record what answering the old index returns | WS21-25 |
| E4 | `ForceStopCascadeTree` (`language_server.proto:3225`): does it stop background `run_command` tasks and child subagent cascades, or only the conversation tree? Compare with `CancelCascadeInvocation` and `CancelCascadeSteps` (`:3226`) | WS21-26 |
| E5 | `GetServerConfiguration` (`:3383`): which fields come back on the IDE hub and on a spawned standalone server? Is `max_num_tracked_workspaces` populated? | WS21-27 |
| E6 | `step_generation_version` (`cortex.proto:1450`): is it set on `WAITING` steps, and does it change when the server retries a step? | WS21-25 |
| E7 | `GetTurnDiff` and `GetRevertPreview`: do they return per-turn file diffs for a Cascade turn that edited files? | WS21-36 |

## Safety

Same rules as WS21-14: a temporary workspace, `'ask'` mode with an allowlist, and cancel in `finally`. E4 deliberately leaves a background task running, so make sure the probe kills it afterwards.

## Done when

Every row has a recorded answer in `PROTOCOL.md`, and the cards it unblocks are updated to match.
