---
taskId: 01M6CP9JD7EHVR40QB7C50JPNP
title: 'Phase 1 acceptance: Familiar over Discord, live on a phone'
status: in-progress
priority: medium
labels:
  - familiar
  - connectors
  - discord
  - acceptance
workstream: WS32
workstreamId: WS32-8
dependsOn:
  - 01M6CP9CEYJ8CHYA507FRQB4P6
effort: medium
order: 0
created: '2026-11-01T23:14:41.700Z'
updated: '2026-11-02T01:58:58.147Z'
---
Spec: [[spec-familiar-connectors]] §10. Needs the owner's phone and their private Discord server, so it's a human-verify pass.

## Checklist
- [ ] Pair from Settings; Send test round-trips a button.
- [ ] A Tell typed in `#familiar` opens a request and its thread.
- [ ] A reply in that thread continues the request.
- [ ] An approval arrives in the thread with a phone ping; Approve on the phone lets the run continue, and the window shows it decided.
- [ ] An approval decided in the window edits the phone message.
- [ ] `/status` is accurate; `/pause` stops new runs; `/resume` restarts them.
- [ ] Quit Kleron, type a message, restart: the message is picked up and a pending approval is re-posted.
- [ ] `detail = counts` sends no summaries and no buttons; `allowApprove` off sends no buttons.
- [ ] A message from another server member (if any) or another channel does nothing.
- [ ] Settle the spec's open questions (merge from the phone, per-project channels, muting push) and record the answers.
- [ ] `npm run lint && npm run typecheck` pass.
