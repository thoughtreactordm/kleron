---
taskId: 01M5ZS54QREMZNB7PRZJC5487B
title: 'Live run timeline: events topic, incremental fetch, newest first, Live toggle'
status: in-review
priority: medium
labels:
  - familiar
  - ui
  - p2.5
workstream: WS31
workstreamId: WS31-28
effort: medium
order: 173
created: '2026-10-27T22:54:34.740Z'
updated: '2026-10-28T23:25:26.586Z'
---
**Goal:** Watch a run's timeline update as it happens, without pressing Refresh. Spec: [[spec-familiar-summary]] S1, S2, §4.1.

### Scope
- **Main:** add a `familiar:changed` topic, `events`, that carries `{ runId, seq }`. Emit it wherever a `run_events` row is written, coalesced to about 4 per second per run.
- **Store:** `runEvents(runId, { afterSeq })` (store, IPC, preload and `stores/familiar.ts`). The existing full read stays for the first load.
- **FamiliarRuns.vue Timeline card:**
  - Render the list **newest first**, with no sort toggle (S1).
  - Add a **Live** `USwitch` in the header. It is shown only while the run is `running`, and its default comes from `familiar.timeline.liveDefault`.
  - While Live is on, new events are prepended. While it is off, they collect behind an "N new" `UBadge` or button that applies them when clicked (S2).
  - Keep the Refresh button for finished runs.
  - Drop the current watch that re-reads every event on each state or cost change, and fetch incrementally instead.
- **Setting:** `familiar.timeline.liveDefault` (bool, default `true`), `tier: 'ungated' // sub-setting of familiar.enabled`. Wire it into `SettingsFamiliar.vue`.

### Verify
- A running run's timeline gains lines with no click. Turning Live off freezes the list and counts new lines.
- Switching the selected run resets the timeline, and nothing from the old run arrives late.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
