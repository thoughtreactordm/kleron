---
taskId: 01M3YNZ3NA5VR3726XA2KJT626
title: 'cascade: check the server contract when attaching or spawning'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - diagnostics
workstream: WS21
workstreamId: WS21-27
dependsOn:
  - 01M3YNZ3N7AJPSV7GPH9Z3NRJV
effort: medium
order: 136
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T17:40:00.000Z'
---
**When an Antigravity update changes something we rely on, we find out mid-turn as a raw 400 or 500. Check what the server offers once, at attach or spawn time, and fail clearly before the first turn.**

Most Cascade breakage so far has come from the server changing under us:

- the IDE version floor rejecting our override
- model ids moving (`gemini-3.7` to `3.8`)
- the hard-coded 10-workspace cap

ACP handles this with an `initialize` handshake. Both sides state their version and capabilities, and anything not advertised counts as unsupported ([initialization.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/initialization.mdx)). Cascade has no handshake, so we have to build our own check. Michael's Kiro adapter does the same for Kiro's catalog and engine version (WS28).

`GetServerConfiguration` (`language_server.proto:3383` in the [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas)) returns `LanguageServerConfig`, which includes:

- `standalone`
- `antigravity_hub`
- `max_num_tracked_workspaces`
- `app_data_dir`
- `workspace_id`

## Work

- After `ensureRunning()` attaches or spawns, run one contract check:
  - call `GetServerConfiguration`
  - read the model catalog
  - confirm each RPC we depend on answers (not 404 or 415)
  - record the server version and the version override in use
- Write the result as one `antigravity:contract` diagnostics entry.
- Read the workspace cap from `max_num_tracked_workspaces` instead of the hard-coded 10. Keep 10 as the fallback.
- If a required RPC is missing or the default model isn't in the catalog, end the attach with one actionable error, such as "Antigravity x.y changed something Kleron needs. Update Kleron or report this." Don't let the user find out on their first turn.
- Re-run the check whenever the server is recycled.

WS21-24 row E5 confirms which fields the IDE hub and a standalone server actually return.

## Test

- Unit: a server answering 404 for a required RPC fails the attach with the actionable error, and records which RPC failed.
- Unit: `max_num_tracked_workspaces: 20` raises the cap; a missing field keeps 10.
- Live: attach to the IDE hub and to a spawned standalone server, and check the diagnostics entry for both.

## As built (code review, 2026-10-02)

- **A missing default model is reported, not fatal.** Blocking would stop every Gemini chat, including chats on a model that's still available; `resolveModelEnum` already falls back. It's logged in the `[antigravity:contract]` report.
- **"Missing" means the server's own missing-method answer:** the router's plain `404 page not found`, Connect `unimplemented`, or HTTP 415. Any other HTTP error is the method answering the probe (live: `GetCascadeTrajectorySteps` with an unknown id returns HTTP 500 `trajectory not found`).
- A fatal result isn't cached, so the next attempt checks again rather than locking chats out until the server restarts.
