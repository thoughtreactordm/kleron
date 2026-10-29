---
taskId: 01M5ZS7FTGN4YK7292MY3FPEQ5
title: >-
  Proposals: persistent mandate, upkeep and policy edits from steering. Tighten
  applies, loosen needs Approve
status: in-review
priority: medium
labels:
  - familiar
  - security
  - ui
  - p2.5
workstream: WS31
workstreamId: WS31-36
dependsOn:
  - 01M5ZS75KEPPSB358PHFZEQ4GM
  - 01M5ZS60FZBNJYRWBZ1T2TXT5C
effort: high
order: 181
created: '2026-10-27T22:55:51.629Z'
updated: '2026-10-29T00:56:36.922Z'
---
**Goal:** Steering can make lasting changes, but nothing that loosens Familiar's limits lands without your explicit Approve. Spec: [[spec-familiar-summary]] S10, S11, §4.5, §4.6.

### Scope
- **`kleron_familiar_propose { target: { kind: 'mandate' | 'upkeep' | 'policy', id }, change }`** replaces the supervisor card's stub. It is available in `steer` runs only.
- **Classifier**, pure and unit-tested in `src/main/familiar/`. It sets `effect: 'tighten' | 'loosen'`:
  - **Tighten:** a lower cap, a stricter tier, a paused or removed upkeep job, a narrower schedule.
  - **Loosen:** the reverse.
  - **Mandate instruction text** always counts as loosen (spec open question 2).
  - A mixed change counts as loosen.
- **Apply:**
  - A tighten applies at once through the existing mandate, upkeep and policy writers, then reports on the steer card.
  - A loosen becomes a `proposal` card with `status: 'pending'`.
  - **Approve** applies it. **Reject** closes it.
  - It expires on `familiar.approvalExpiryHours`, like approvals.
- **Render** (in the feed UI), reusing chat renderers (§4.6):
  - Instruction text: `ChatPlanCard`, using its `approve` / `reject` emits.
  - Repo-file diffs: `ChatDiffCard` with a unified `patch`. Build a patch from before and after; don't add a new diff component.
  - Value changes (caps, tiers, schedules): the `KleronSettingsWidget` row pattern (label plus new-value badges). Lift the markup or feed it a settings-shaped spec, whichever is less code.
- **Audit:** every apply, approve and reject is written to the audit log.

### Verify
- Classifier tests cover each target kind, mixed changes and instruction text.
- A tighten applies at once. A loosen waits, Approve applies it, Reject leaves it unchanged, and expiry works.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
