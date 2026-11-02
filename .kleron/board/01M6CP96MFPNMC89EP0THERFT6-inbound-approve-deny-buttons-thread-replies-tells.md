---
taskId: 01M6CP96MFPNMC89EP0THERFT6
title: >-
  Inbound: Approve/Deny buttons, thread replies, Tells from the channel, and
  /status, /pause, /resume
status: in-review
priority: medium
labels:
  - familiar
  - connectors
  - discord
workstream: WS32
workstreamId: WS32-6
dependsOn:
  - 01M6CP8XX2WWWE9998DPVK0E90
effort: high
order: 11
created: '2026-11-01T23:14:29.644Z'
updated: '2026-11-02T01:36:16.000Z'
---
Spec: [[spec-familiar-connectors]] C8, C9, C10, §3.2 (inbound, echo), §4.

## Change
- **Buttons.** `custom_id` = `fa:<approvalId>:<a|d>:<hash8>`. Act only if the clicker is the owner, the approval is still `pending`, and `hash8` matches its `payloadHash`. Then `RunEngine.approve(id)` / `deny(id)` (the same path as `familiar:approve` / `familiar:deny`). Edit the message to show the outcome ("Approved from Discord, 14:02") and remove the buttons. Stale, decided, expired or mismatched → refuse with an edit that says why. Record `via: 'connector'` on the `familiar:approval` run event.
- **Thread reply** in a request's thread → `RunEngine.replyToRequest(cardId, text)` through `connector_refs`.
- **Plain message** in the bound channel, or `/tell` → `RunEngine.supervise({ text, origin: 'connector' })`. The reply's first update opens the request's thread.
- **`/status`**: what's waiting (approvals, parked) and what's running, from the store. **`/pause`** and **`/resume`**: `FamiliarHost.pauseAccesses()` / `resumeAccesses()`.
- **Echo.** Owner updates that came in through the connector aren't posted back.
- Attachments are ignored with a short reply saying so.
- Errors from `RunEngine` (e.g. "Keep it under N characters") are replied in the thread, not swallowed.

## Acceptance
- Unit tests: every C9 refusal case; wrong user; a non-pending approval; echo suppression; `allowApprove` off refuses clicks on old buttons.
- Live: approve from the phone and the run continues; reply in a thread and the request continues; type in `#familiar` and a request opens; `/pause` stops new runs.
- Lint and typecheck pass.
