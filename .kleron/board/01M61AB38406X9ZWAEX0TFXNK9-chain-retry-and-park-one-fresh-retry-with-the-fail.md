---
taskId: 01M61AB38406X9ZWAEX0TFXNK9
title: >-
  Chain retry and park: one fresh retry with the failure attached, then an inbox
  item with Retry, Skip, Continue in chat, Stop
status: todo
priority: high
labels:
  - familiar
  - architecture
  - p2.4
workstream: WS31
workstreamId: WS31-44
dependsOn:
  - 01M61AARFMBYP1JHXX6PMY20MZ
effort: medium
order: 11
created: '2026-10-28T13:14:10.049Z'
updated: '2026-10-28T14:02:07.880Z'
---
**Goal:** A failed card gets one cheap second chance, and then waits for you with a clear explanation. Spec: [[spec-familiar-chains]] CH7, §4.7.

### Scope
- **Failure kinds:**
  - the checks add new failures
  - the run ends `failed` or `interrupted`
  - `kleron_task_blocked`
  - no commits
  - uncommitted changes left behind
- **Retry** (`familiar.chain.retries`, default 1):
  - Use the existing `resume` path on the same card branch, with a fresh session.
  - The prompt gets a **Previous attempt** block: the failure kind, the clipped new check failures or the stop or block reason, and the last attempt's handoff note if there is one.
  - Append the new run to `step.runIds`.
- **Park,** after retries are used up:
  - Set the chain to `parked` with a reason, and keep the step `failed`.
  - Add a `chain` `InboxItem` kind (`types.ts`, inbox mapping, `FamiliarInbox.vue`) that shows the card, the failure summary and the clipped output under a disclosure. Its actions:
    - **Retry:** one more attempt, with an optional note from you added to the prompt.
    - **Skip card:** enabled only when no remaining chain card depends on it. Marks the step `skipped`; the card stays where it is on the board.
    - **Continue in chat:** the existing flow. The card leaves the chain (`skipped`, "continued in chat").
    - **Stop chain:** ends the episode and keeps the phase branch.
  - Notify with a `blocked` notice (D21 routing).
- **Hook for the coordinator:** route the "retries exhausted" decision through one function, so the coordinator card can swap park for a coordinator turn without touching the retry code.
- **Setting:** `familiar.chain.retries`, `tier: 'ungated' // sub-setting of familiar.enabled`, wired into `SettingsFamiliar.vue`.

### Verify
- Engine tests:
  - a failure retries once with the Previous attempt block
  - a second failure parks
  - each inbox action does what it says
  - Skip is refused when a dependent remains
- `npm run lint && npm run typecheck`. GUI check of the inbox item in your dev instance.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
