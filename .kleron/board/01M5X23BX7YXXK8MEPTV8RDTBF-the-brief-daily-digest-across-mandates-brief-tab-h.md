---
taskId: 01M5X23BX7YXXK8MEPTV8RDTBF
title: >-
  The brief: daily digest across mandates, Brief tab, history and export to
  artifact
status: in-review
priority: high
labels:
  - familiar
  - ui
workstream: WS31
workstreamId: WS31-19
dependsOn:
  - 01M5X231AV9F419QJ41X9NPMTC
effort: medium
order: 35
created: '2026-10-26T21:33:10.437Z'
updated: '2026-10-27T02:19:33.910Z'
---
**Goal:** Each morning, one legible page of what Familiar did, what waits on you, and what it found. Spec: [[spec-familiar]] D4, D17, D21, §5.3 (`briefs`), §5.4, §5.8, §5.10.

### Scope
- **Schedule:** a host-level scheduler source (WS31-18), not per mandate.
  - New settings: `familiar.brief.enabled` (default `true`), `familiar.brief.time` (default `'08:00'`) and `familiar.brief.weekdays` (default Mon–Fri), in the system timezone.
  - Catch-up follows Q2: one brief after a resume or login that missed one.
  - Add a palette entry, "Familiar: Generate brief now".
- **Producer** (`src/main/familiar/brief.ts`): deterministic markdown built from the store, with one section per active project mandate covering the time since the previous brief:
  - Runs by end state: done (summary, branch, PR), failed, parked (`stopReason`), and interrupted runs waiting on a resolution.
  - Pending approvals: count and oldest age.
  - Familiar cards in review.
  - Spend against the cap, and quota draw from `ledger`.
- **Contributors:** a small `BriefContributor` registry for sections that come from other cards. Upkeep findings (WS31-20) and catalog changes (WS31-22) plug in here rather than being hard-coded.
- **Summary line:**
  - Make one optional, tool-less summarization call through the router at the cheapest tier that fits, with the sections passed as fenced data.
  - If no model is reachable, or the day's cap is spent, ship the deterministic brief.
  - Record the spend in `ledger` under a host key.
- **Storage:** `saveBrief` (it already exists) with its sources. Personal content never goes into a repo (D17).
- **Brief tab** in FamiliarPanel (§5.10 lists it, P1 left it out):
  - Today's brief, rendered with the existing chat markdown renderer.
  - Past briefs in a list.
  - **Export to artifact:** pick a project, then write it through the existing artifact service. This is an explicit action only (D17).
  - The inbox's brief item links to the tab.
- **Notice:** "brief ready" is a `report` notice. It toasts while the window is visible and only adds to the badge while it's hidden, with no OS notification (D21).
- **Settings:** the `familiar.brief.*` keys are `tier: 'ungated' // sub-setting of familiar.enabled`. Wire them into `SettingsFamiliar.vue`.

### Verify
- Producer unit test against a fixture store. Generate now works.
- The schedule fires once per day, plus one catch-up after a missed slot.
- Export writes an artifact only into the chosen project, and nothing else lands in any repo.
- With the router unavailable, you get the deterministic brief.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
