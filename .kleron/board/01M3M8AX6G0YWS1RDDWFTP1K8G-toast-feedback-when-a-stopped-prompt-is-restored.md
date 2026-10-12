---
taskId: 01M3M8AX6G0YWS1RDDWFTP1K8G
title: Toast feedback when a stopped prompt is restored
status: backlog
priority: low
labels:
  - chat
  - ux
workstream: WS10
workstreamId: WS10-15
order: 131
created: '2026-09-28T15:00:00.000Z'
updated: '2026-10-12T13:10:54.801Z'
---
**Kleron silently reinstates a cancelled prompt into the composer after Stop — the text just reappears with no explanation.**

`onStopTurn` in `src/renderer/src/components/panels/chat/Chat.vue:1368` calls `chatStore.stopCurrentTurn(...)`, and when the composer is empty it sets `input.value = reinstated`. Nothing tells the user why their box just filled back in. `Chat.vue` already imports `useToast()` (`Chat.vue:738`) and uses `toast.add({ title, description, color, icon })` elsewhere (e.g. `Chat.vue:1307`, `Chat.vue:1339`) — no new pattern needed, just a call.

## Work
- In `onStopTurn` (`Chat.vue:1368-1375`), after `input.value = reinstated`, call `toast.add({ title: 'Prompt restored to composer', description: 'Edit and resend when ready.', color: 'neutral', duration: 2500 })` (match the existing `toast.add` shape used elsewhere in the file; confirm `color`/`icon` conventions against the two examples at `Chat.vue:1307` and `Chat.vue:1339` rather than inventing new ones).
- If the stop-marker card (sibling card, taskId `01M3M8AX6F2C60JSG274QDASF2`) lands first, decide whether the toast and the system-message line are both wanted (they may be redundant — the transcript line already says "Prompt restored to composer") or whether the toast is only useful as a shorter-lived nudge on top of it.

## Verify
1. Type nothing in the composer, start a turn, click Stop. A toast appears ("Prompt restored to composer" / "Edit and resend when ready.") alongside the composer text reappearing.
2. Start a turn with existing text already in the composer, click Stop. No toast fires (nothing was reinstated).
3. `npm run lint && npm run typecheck`.

## Open questions
- The source doc (`docs/TASK-chat-stop-marker-rewind-prompt-history.md`) calls this "Visible Prompt Reinstate" and treats it as a toast; confirm with the stop-marker card owner whether both the toast and the transcript system line should ship, or just one.
