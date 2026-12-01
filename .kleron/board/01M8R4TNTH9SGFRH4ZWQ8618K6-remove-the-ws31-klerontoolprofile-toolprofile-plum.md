---
taskId: 01M8R4TNTH9SGFRH4ZWQ8618K6
title: >-
  Remove the WS31 KleronToolProfile / toolProfile plumbing from adapters and the
  tool gate
status: in-review
priority: medium
labels:
  - hardening
  - dead-code
workstream: WS46
workstreamId: WS46-6
dependsOn:
  - 01M8R2KPREB9G2RDBE80M7MS93
order: 2
created: '2026-12-01T06:31:44.717Z'
updated: '2026-12-01T14:55:45.911Z'
---
Follow-up to WS46-2 ([[spec-codebase-hardening]] D2). Only the retired WS31 host (deleted in WS46-2) ever set a session's `toolProfile`, so it is now always undefined. The plumbing is still threaded through every adapter.

## Scope
- Delete `KleronToolProfile` from `src/shared/familiar/helpers.ts` and the `toolProfile` option/field from `AcpChatSession.ts`, `agySession.ts`, `perTurnCliSession.ts`, `http-agentic/session.ts`, `ClaudeStreamSession.ts`, `KleronMcpService.ts` and `shared/executors/executor.ts`.
- In `src/main/kleron-tools/gate.ts`: drop `toolProfileGate`, and drop the `familiar` / `personal` / `supervisor` / `coordinator` gate flags along with `isFamiliar`. `gateWindow` and `gateHub` then lose their Familiar branch.
- Update `projectBinding.test.ts` and any other tests that set those flags.
- Check whether `RunBilling` and `FAMILIAR_MIN_CONTEXT_TOKENS` in `helpers.ts` are still reached by a live path. Remove whatever isn't.

## Done when
- No `toolProfile` / `KleronToolProfile` references remain, and Squad jobs, Hub chats and normal chats still get the same tool sets.
- Lint, typecheck and tests pass.
