---
taskId: 01M5ZS75KEPPSB358PHFZEQ4GM
title: >-
  Supervisor turn: a steer-triggered run with tools over Familiar's state, and
  run-scoped overrides
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - security
  - p2.5
workstream: WS31
workstreamId: WS31-35
dependsOn:
  - 01M5ZS6SVYXR6DNNNRWE516BWJ
  - 01M5ZS687Y12R5VXY84SYW360N
effort: high
order: 180
created: '2026-10-27T22:55:41.162Z'
updated: '2026-10-29T00:35:07.247Z'
---
**Goal:** One open-ended owner prompt drives Familiar: it redirects runs, manages their lifecycle and budget, and overrides a mandate for one run. No full chat needed. Spec: [[spec-familiar-summary]] S8–S12, §4.5.

### Scope
- **`RunEngine.supervise({ text, scope?: { runId } | { mandateId } })`** queues a run with trigger `steer`:
  - **Agent:** the scoped mandate's default agent, or the personal mandate's when unscoped. It bills to that mandate's daily cap (S9). Reuse `runAgent.ts` resolution.
  - **No worktree and no writer lease.** It is read-only on repos. It starts ahead of queued goal runs, because it is the owner waiting.
  - **Prompt:** the owner's text as an owner instruction (S12), plus a compact state snapshot: runs, mandates, pending approvals, recent card headlines.
- **Tools**, available only in `steer` runs:
  - `kleron_familiar_runs`: list runs and read one, with recent events
  - `kleron_familiar_steer { runId, message, interrupt? }`, through `RunEngine.steer`
  - `kleron_familiar_run_control { runId, action: pause | stop | resume | requeue | prioritize }`. Reuse the existing stop, resume and unassign paths. Pause means hold a queued run; it is not a new state machine unless review says otherwise.
  - `kleron_familiar_run_budget { runId, capUsd?, agentId? }`: run-scoped
  - `kleron_familiar_override { runId, instructions?, limits? }`: stored as `run.overrides` and copied into the run's resume runs. The run prompt reads them ahead of the mandate's instructions. They expire when the run chain ends.
  - Persistent edits (`kleron_familiar_propose`) belong to the proposals card. Leave a stub here that says so.
- **Policy:** these tools are local, so they are `auto`. They can't create grants, approve approvals (spec open question 1) or change tiers.
- **Result:** a `steer` card ("Familiar did…") listing each tool action with links to the runs it touched. The supervisor's closing message is the card body.
- **IPC and preload:** `familiar:supervise`.

### Verify
- Unit tests:
  - scoping picks the right agent and cap
  - each tool calls the right RunEngine path
  - overrides carry into resume runs and expire
  - no grant or tier change is reachable
- Real run: "stop the docs upkeep and tell the WS30 run to skip Jira" does both and posts a steer card.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
