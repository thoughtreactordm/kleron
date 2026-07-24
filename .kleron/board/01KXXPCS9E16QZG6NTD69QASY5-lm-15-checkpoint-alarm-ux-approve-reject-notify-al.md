---
taskId: 01KXXPCS9E16QZG6NTD69QASY5
title: 'LM-15 · Checkpoint & alarm UX (approve/reject, notify, alarm)'
status: in-progress
priority: high
labels:
  - ui
  - renderer
  - guards
workstream: WS13
workstreamId: WS13-20
dependsOn:
  - 01KXXPAXBN4E8DBH4W8J1Z1BCB
  - 01KXXPBY4HAX56SP4HAHE34ASC
effort: medium
order: 4
created: '2026-07-19T17:22:15.981Z'
updated: '2026-07-24T18:45:29.966Z'
---
**Phase 5 — Live run UX (renderer). The human side of the gate.**

**Intent:** Make checkpoints actionable and make guard alerts land.

**Touch:** renderer checkpoint UI + notification surfaces.

**Behaviour:** at a paused gate, show approve / reject / edit-and-continue with the guard's verdict + reason; guard `notify` → toast/push; guard `alarm` → a loud, prominent modal/sound (the "raise an alarm" case from the user's guard vision).

**Reuse:** existing toast + push-notification patterns.

**AC:** a paused gate shows an actionable prompt that resumes the run; `alarm` raises a prominent blocking alert; `notify` raises a non-blocking toast/push.
