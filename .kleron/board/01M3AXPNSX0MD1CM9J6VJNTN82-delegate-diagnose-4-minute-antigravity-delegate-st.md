---
taskId: 01M3AXPNSX0MD1CM9J6VJNTN82
title: >-
  delegate: diagnose ~4-minute Antigravity delegate stalls and add runner
  diagnostics
status: backlog
priority: high
labels:
  - antigravity
  - delegate
  - reliability
workstream: WS21
workstreamId: WS21-16
effort: medium
order: 99
created: '2026-09-24T23:58:36.849Z'
updated: '2026-09-24T23:58:36.849Z'
---
**Half of the Antigravity delegate jobs on 2026-09-24 died with a stall error, and nothing recorded why.**

During the WS21 delegation run, 6 of 12 `antigravity:gemini-3.8-flash-high` jobs ended with "The Cascade agent stopped producing steps for 90s and did not respond to a nudge; the turn was ended." Each one ended about 230–280s in.

Several had already written all their files before stalling, so the work landed but the job reported failure. Short briefs with exact edits finished; open-ended briefs (explore, then edit) stalled.

`runAntigravityDelegate` (`src/main/services/delegate/runners.ts:986-1105`) writes nothing structured to `diagnostics.jsonl`. Its only output is `[delegate-policy]` lines. `AntigravitySession`'s `slog` events do not cover delegate cascades.

## Work

- Add `slog`-style structured events to the delegate runner, using the same `diagnostics.jsonl` console tee:
  - job start (model, cascadeId, timeoutMs)
  - step type and status transitions
  - stall-nudge
  - give-up reason
  - final status
- Take the battery card's C1 (stall repro with the last step types and statuses) and C2 (nudge acceptance, whether `maxGeneratorInvocations` resets per send) findings and fix the cause. Candidates already visible in code:
  - the wall-clock `timeoutMs` is also passed as the pending-step budget
  - the single-nudge limit (`MAX_STALL_NUDGES = 1`, `cascadeStallWatchdog.ts:72`)
  - a final step that never reaches a terminal status
- When a stall happens after files were written, say so in the job result, so the orchestrator knows to check the diff rather than discard the job.

## Test

- **Unit:** the new log events are emitted for start, nudge, give-up and completion, using the existing `fakeClient()` harness.
- **Live:** the battery's C1 repro completes without a stall, or fails with a logged, specific reason.
