---
taskId: 01M42BHJYVNHJG0NJTJ644NX5Z
title: 'cascade: show a backgrounded command''s final output on its task chip'
status: backlog
priority: low
labels:
  - antigravity
  - cascade
  - chat-ui
workstream: WS21
workstreamId: WS21-40
effort: medium
order: 148
created: '2026-10-04T02:30:00.000Z'
updated: '2026-10-04T02:30:00.000Z'
---
**The tool card for a backgrounded `run_command` settles when the command goes async, with the output captured up to then; the full output arrives later in the `task_notification` system message, which the chat does not render, so the user sees the final output only through Gemini's own report.**

## Work

Render the notification's output, or a link to `taskDetails.logUri` (the server's task log), on the background task chip (`ChatWaitingBar.vue` and the background tasks store).

Chat parts are append-only and the result lands in a later bubble, so this is renderer work on the chip, not on the tool card.

Key pieces:
- Capture `taskDetails.logUri` or final output from `task_notification` in the background task store.
- Update `ChatWaitingBar.vue` to expose a toggle, drawer, or clickable link for the task log.
- Keep the tool card behavior unchanged, settling on async launch while the chip tracks final status.

## Origin

Split out of WS21-38 (card 01M3Z6XSQZ2A2T3T5SGKPSZGCD), see its "Known change" section.

## Experience modes

All modes.
