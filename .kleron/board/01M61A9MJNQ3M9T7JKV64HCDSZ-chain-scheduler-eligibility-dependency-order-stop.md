---
taskId: 01M61A9MJNQ3M9T7JKV64HCDSZ
title: >-
  Chain scheduler: eligibility, dependency order, stop points, live pickup and
  the episode lifecycle
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.4
workstream: WS31
workstreamId: WS31-40
dependsOn:
  - 01M61A949APWKCSX78V0F48BK4
effort: high
order: 39
created: '2026-10-28T13:13:22.258Z'
updated: '2026-10-28T15:40:48.379Z'
---
**Goal:** The host, not a model, decides which card the chain works next, re-checked after every step. Spec: [[spec-familiar-chains]] CH2, CH3, CH12, §4.2, §4.3.

### Scope
- **`chainSelect.ts`**: a pure function, Electron-free and unit-tested, that takes the owned workstream's cards, the chain's steps and the bindings, and returns `next | wait(reason) | land | idle`.
  - **Eligible:**
    - in the workstream and matching the filter (`labels` / `excludeLabels`)
    - in a board column before in-review, never triage
    - not held by a chat
    - not human-only (`verification`, or the mandate's `humanLabels`)
    - every `dependsOn` blocker either Done or `merged` in this chain
  - **Order:** topological, then priority (urgent → none), then board position.
  - **Stop points:**
    - blocked cards remain but none is eligible → `wait`, naming the blocker
    - only human-only cards, or nothing, remain → `land`
    - a `dependsOn` cycle → `wait`, naming the cycle
- **The loop in RunEngine:**
  - On Assign, start episode 1 (a new `Chain`; the phase-branch card cuts the branch) when `next` exists.
  - When a chain step's run ends, record the outcome and call select again. This is **live pickup**: new or edited cards are read fresh from the board each time.
  - `next` queues the card's goal run as a chain step. Queuing goes through the existing `submitGoal` and admission path, so the lease, `runsPerDay`, the daily cap and the quota reserve apply unchanged.
  - Store waits as `status: 'waiting'` plus `waitReason`, and re-check them on the existing re-check timer (`FamiliarHost.ts`).
- **Run window** (`any | working-hours | outside-working-hours`) gates only the *start* of a step, using the mandate's schedule.
- **Chain cap:** an optional `capUsd` per ownership is checked before each step, alongside the mandate's cap.
- **Owner controls in main:** Pause (finish the current step, then hold), Resume, Stop (end the episode, keep the phase branch), Release (the model card).
- Stub `land`: set `status: 'landing'` and stop. The landing card implements it.

### Verify
- `chainSelect` tests:
  - topological order and tie-breaks
  - human-only stop
  - an external blocker waits
  - a cycle waits
  - a card added mid-chain is picked up
  - a card held by a chat is skipped
- Engine tests: one step at a time; a cap or quota wait resumes on re-check; Pause, Resume and Stop.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
