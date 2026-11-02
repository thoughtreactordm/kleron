---
taskId: 01M6CP9CEYJ8CHYA507FRQB4P6
title: >-
  Desktop reflection: decisions made in Kleron update the phone, pending
  approvals re-post after reconnect
status: in-review
priority: medium
labels:
  - familiar
  - connectors
  - discord
workstream: WS32
workstreamId: WS32-7
dependsOn:
  - 01M6CP96MFPNMC89EP0THERFT6
effort: medium
order: 12
created: '2026-11-01T23:14:35.611Z'
updated: '2026-11-02T01:51:07.726Z'
---
Spec: [[spec-familiar-connectors]] C12, §3.2 (desktop decisions, delivery records), §3.4 (offline catch-up), §7 (lost clicks).

## Change
- `FamiliarHost` passes the hub one `onApprovalDecided(approval)` callback, called from the `RunEngine.approve` / `deny` path whatever the source. No new emitter framework.
- The hub finds the message(s) through the approval's `deliveries` and edits them ("Approved in Kleron, 14:02", buttons removed). An approval that expires gets the same treatment.
- After the adapter reconnects and catches up, any approval still `pending` whose message predates the disconnect is re-posted with fresh buttons, and the old message is edited to point at the new one.
- Requests answered or withdrawn in the window (`withdrawRequest`) post a one-line note to their thread.

## Acceptance
- Live: approve in the window and the Discord message updates within seconds; quit Kleron with an approval pending, restart, and a fresh approval message arrives that works.
- Unit tests with the fake adapter for both paths.
- Lint and typecheck pass.
