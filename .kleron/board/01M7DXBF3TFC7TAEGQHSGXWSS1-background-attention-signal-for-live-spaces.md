---
taskId: 01M7DXBF3TFC7TAEGQHSGXWSS1
title: Background attention signal for live spaces
status: in-progress
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-16
dependsOn:
  - 01M7DXACSVNAFSAXHPC31YGZ52
order: 0
created: '2026-11-14T20:53:00.152Z'
updated: '2026-11-15T00:49:03.227Z'
---
Spec: [[spec-hub]] (H19, Navigation "Attention on the logo"; P2 findings, card P2-h). Pulled forward from P3 on 2026-11-14.

Without it, a permission prompt or `ask_user` from an agent in a background space only reaches the user as an OS notification (WS34).

## Scope
- Feed the proof's dormant code from per-space permission and `ask_user` state:
  - the tile's `needs-you` dot
  - the logo's attention cycle
  - the H19 strip sort (`orderStrip`), longest-waiting first
  - the Spaces menu's Needs you list and badge
- The visible space's own prompts don't light the logo (they're on screen already).
- An item counts until it is resolved, not until it is seen.
- Out of scope (P3): the Hub's full Needs-you inbox across spaces, Familiar approvals, and unreachable notices.

## Done when
- A permission prompt in a hidden space lights its tile dot and starts the logo's cycle, and that tile moves up the strip. Answering it clears all three.
