---
taskId: 01M6CP9Y8RG475KHNRBZBEV0SQ
title: 'Phase 2 acceptance: Familiar over Telegram, live on a phone'
status: backlog
priority: low
labels:
  - familiar
  - connectors
  - telegram
  - acceptance
workstream: WS32
workstreamId: WS32-10
dependsOn:
  - 01M6CP9SA6KHWBQBF8Y8HNSN83
effort: low
order: 181
created: '2026-11-01T23:14:53.845Z'
updated: '2026-11-01T23:14:53.845Z'
---
Spec: [[spec-familiar-connectors]] §3.7, §10. Human-verify pass on a phone with Telegram installed.

## Checklist
- [ ] Pair via the deep link; Send test round-trips a button.
- [ ] A Tell typed to the bot opens a request; replying to any of that request's messages continues it.
- [ ] An approval arrives with a notification; Approve from the phone lets the run continue; deciding in the window edits the phone message.
- [ ] Press a button while Kleron is quit, restart: the press is handled (or reported stale) within the 24 h window.
- [ ] Switching provider Discord ↔ Telegram stops one adapter and starts the other cleanly; bindings are per provider.
- [ ] `npm run lint && npm run typecheck` pass.
