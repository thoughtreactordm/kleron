---
taskId: 01M66WR4SH9MBPB4JFXKADCMTC
title: >-
  Verify Cursor for Familiar: live run, steering and request replies, then join
  the verified brands
status: in-review
priority: medium
labels:
  - familiar
  - models
  - p3
workstream: WS31
workstreamId: WS31-82
dependsOn:
  - 01M66WNVCMVXE97YNE9Y4V1J85
effort: high
order: 46
created: '2026-10-30T17:12:04.142Z'
updated: '2026-10-31T01:55:30.342Z'
---
Spec: [[spec-familiar-p3]] P10, §4.6; [[spec-familiar]] D22, §14.1; [[cli-per-run-shell-hooks]]. Harness: `.claude/ws31-live` ([[live-gate-harness]]).

## Change
- Run the live Familiar scenario on Cursor: the per-run plugin (`--plugin-dir`) with `preToolUse` and `beforeMCPExecution` failing closed, the `kleron_familiar_*` tools, findings, and cost accounting. Cursor has no usage fetcher, so Krew D28 applies (an unreadable meter lets the run go); make sure the brief and ledger say so rather than showing zero.
- **Steering:** mid-turn if the Cursor session supports it, otherwise a declared capability that queues the steer for the next turn.
- **Request replies:** resume the supervisor session with Cursor's resume flag.
- Fix what breaks, then add `'cursor'` to `FAMILIAR_VERIFIED_BRANDS`. Record the findings in [[spec-familiar-p3]] §4.6 as "As built".

## Acceptance
- The harness passes on Cursor; a Cursor-answered request accepts a reply; a steer reaches it or is queued with the reason shown.
- Lint, typecheck and tests pass.
