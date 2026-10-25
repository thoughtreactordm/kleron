---
taskId: 01M5T1BMR6VQ56WPW38HA81K4D
title: >-
  LocalAgentExecutor: injectable permission handler and no bypassPermissions for
  Familiar
status: in-progress
priority: high
labels:
  - familiar
  - security
workstream: WS31
workstreamId: WS31-8
dependsOn:
  - 01M5T1AJE9KYH7TFBN8ERD89GJ
effort: medium
order: 3
created: '2026-10-25T17:22:29.763Z'
updated: '2026-10-25T18:56:51.061Z'
---
**Goal:** Let a caller give `LocalAgentExecutor` its own permission handler, so Familiar runs answer every permission request through the PolicyGate instead of the executor's default `bypassPermissions`, which auto-allows everything. Spec: [[spec-familiar]] D18, §14.1 item 6.

### Scope
- **`ExecutionRequest`** gains an optional `permissionHandler` and `permissionMode`.
  - When a handler is given, `LocalAgentExecutor` (`:204`, `:320`) must not set `bypassPermissions`.
  - Claude runs in `default` mode, and its `can_use_tool` requests are answered main-side by the handler.
  - This makes `can_use_tool` the second gate layer behind the PreToolUse hook (the per-brand wiring card).
- **Plumbing:** the handler goes through `AgentSessionService.start` to the brand session's permission path (`ClaudeStreamSession`'s `can_use_tool` handling, Kiro's `session/request_permission`). Reuse the existing `PermissionDecision` shape.
- **No silent raise:** a Familiar run can't be built without a handler, and asking for `bypassPermissions` together with a handler throws (§9, Krew D54).
- **Existing callers** (Artifact Refine executors, delegates) keep today's default.

Do this after WS31's project-binding card, because both touch `ExecutionRequest` and `LocalAgentExecutor`.

### Verify
- `LocalAgentExecutor.test.ts`: with a handler, the fake session gets `default` mode and every permission request reaches the handler. Without one, behaviour is unchanged.
- A handler that denies stops the tool. The session gets a deny with a reason and the turn continues.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
