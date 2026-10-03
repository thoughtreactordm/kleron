---
taskId: 01M3YNZ3N9PFEMN0F6Q7AH421Y
title: 'cascade: Stop ends the whole cascade tree and closes pending cards'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - subagents
workstream: WS21
workstreamId: WS21-26
dependsOn:
  - 01M3YNZ3N7AJPSV7GPH9Z3NRJV
effort: medium
order: 135
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:50:00.000Z'
---
**Stop only cancels the current Cascade invocation. Child subagent cascades and background tasks keep running on the server, and anything Kleron was waiting on stays open.**

Today Stop calls `CancelCascadeInvocation`. The published schema ([`language_server.proto`](https://github.com/jkfujinami/antigravity-grpc-schemas)) has two more cancel RPCs:

- `ForceStopCascadeTree { conversation_id }` (`:3225`) recursively stops a conversation and every descendant, and returns `stopped_conversation_ids`.
- `CancelCascadeSteps { cascade_id, step_indices }` (`:3226`) cancels specific steps without ending the invocation.

ACP sets out what a complete cancel looks like ([prompt-turn.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/prompt-turn.mdx)):

- every pending permission request is answered as `cancelled`
- every unfinished tool call is marked cancelled as soon as the cancel is sent
- tool updates that arrive late are still accepted
- the turn ends with a `cancelled` stop reason, not an error

## Work

- On Stop, call `ForceStopCascadeTree` for the conversation after `CancelCascadeInvocation`, as long as WS21-24 row E4 confirms it stops subagents and background tasks. Log the returned `stopped_conversation_ids`.
- Close every open permission and question card for the conversation as "Cancelled". Don't leave them actionable.
- Mark unfinished tool cards as cancelled straight away. Still apply any late step updates the server sends.
- Clear outstanding background tasks for the conversation so the waiting bar settles.
- Use `CancelCascadeSteps` only if E4 shows a reason to cancel a single hung step without ending the turn.

## Test

- Unit: Stop with a pending permission card closes it as cancelled, and nothing is sent to the server for it.
- Unit: a tool update arriving after Stop updates its card and doesn't reopen the turn.
- Live: start a turn that spawns a subagent and a background `run_command`, press Stop, and confirm with `GetAllCascadeTrajectories` or the IDE that nothing is still running.

**Live result (2026-10-02, Antigravity 2.19.1, `__live__/subagentStop.live.ts` row S1):** with a native child running `ping -n 45`, `stopCascade(parent)` returned both the child's and the parent's ids. `GetAllCascadeTrajectories` showed the child `CANCELING` two seconds later and `IDLE` by eight, and its `RUN_COMMAND` step ended as `CANCELED`. The tree stop reaches a running child. Whether the child's process survives, as the parent's did in E4, is WS21-37.
