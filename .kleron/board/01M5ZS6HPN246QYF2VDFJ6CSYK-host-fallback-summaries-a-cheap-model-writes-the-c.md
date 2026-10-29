---
taskId: 01M5ZS6HPN246QYF2VDFJ6CSYK
title: >-
  Host fallback summaries: a cheap model writes the card when the agent stays
  quiet
status: in-review
priority: medium
labels:
  - familiar
  - models
  - p2.5
workstream: WS31
workstreamId: WS31-33
dependsOn:
  - 01M5ZS687Y12R5VXY84SYW360N
effort: medium
order: 178
created: '2026-10-27T22:55:20.786Z'
updated: '2026-10-29T00:43:20.848Z'
---
**Goal:** No run or approval is left without a readable explanation, even when the agent never reports. Spec: [[spec-familiar-summary]] S6, §4.4.

### Scope
- **Triggers:**
  - An approval was queued with no `why` by the end of the agent's turn.
  - A run stopped (done, failed, parked or interrupted) with no agent report since its last state change.
  - A running run has posted no report for `familiar.summary.quietMinutes` (default 15).
- **Call:**
  - One tool-less summarization through the router: taskClass `read-digest`, the cheapest tier that fits.
  - Input is the run's goal, its recent `run_events` (including activity) and the pending approval, passed as fenced data (D19).
  - Reuse the brief's summarizer path in `brief.ts` (`summarizeBrief`'s router call) rather than adding a second one.
  - Record spend in `ledger` under `host:summary`.
- **Output:**
  - A `FamiliarCardUpdate` with `author: 'host'`, or the approval's `why` marked as host-written. The feed shows a small "summarized" hint.
  - With no model reachable, or the cap spent, write nothing and keep today's deterministic text.
- **Settings:**
  - `familiar.summary.hostFallback` (bool, default `true`)
  - `familiar.summary.quietMinutes` (number, default 15)
  - Both are `tier: 'ungated' // sub-setting of familiar.enabled`. Wire them into `SettingsFamiliar.vue`.

### Verify
- Unit tests:
  - each trigger fires once and not again until new events arrive
  - nothing runs with the setting off
  - an unreachable router writes nothing
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
