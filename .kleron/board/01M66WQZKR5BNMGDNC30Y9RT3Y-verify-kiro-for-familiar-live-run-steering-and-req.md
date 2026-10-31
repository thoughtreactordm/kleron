---
taskId: 01M66WQZKR5BNMGDNC30Y9RT3Y
title: >-
  Verify Kiro for Familiar: live run, steering and request replies, then join
  the verified brands
status: in-review
priority: medium
labels:
  - familiar
  - models
  - p3
workstream: WS31
workstreamId: WS31-81
dependsOn:
  - 01M66WNVCMVXE97YNE9Y4V1J85
effort: high
order: 45
created: '2026-10-30T17:11:58.836Z'
updated: '2026-10-31T01:13:37.293Z'
---
Spec: [[spec-familiar-p3]] P10, §4.6; [[spec-familiar]] D22; [[ws28-4-kiro-acp-session]], [[ws28-8-kiro-mcp-attachment]]. Harness: `.claude/ws31-live` ([[live-gate-harness]]).

## Change
- Run the live Familiar scenario on Kiro (ACP, `kiro-cli acp --agent-engine=v3`): gate denials through `session/request_permission` answered main-side, the `kleron_familiar_*` tools over the attached Kleron MCP endpoint, findings, cost and quota accounting (Kiro usage via `ProviderUsageService`).
- **Steering:** `RunEngine.steer` into a live Kiro turn. If ACP can't inject mid-turn, declare the capability and queue the steer for the next turn (summary open question 3, the WS10 capability rule); the Tell bar says which.
- **Request replies:** resume the supervisor session with ACP `session/load`.
- **Continue in chat:** fork or seed per [[spec-familiar]] Q6.
- Fix what breaks, then add `'kiro'` to `FAMILIAR_VERIFIED_BRANDS`, so the access/directive agent picker and the router offer it. Record the findings in [[spec-familiar-p3]] §4.6 as "As built".

## Acceptance
- The harness passes on Kiro; a Tell answered by Kiro accepts a reply in the same thread; a steer reaches a live Kiro run or is queued with the reason shown.
- Lint, typecheck and tests pass.
