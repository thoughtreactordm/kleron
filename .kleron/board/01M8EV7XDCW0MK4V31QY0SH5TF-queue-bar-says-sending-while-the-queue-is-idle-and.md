---
taskId: 01M8EV7XDCW0MK4V31QY0SH5TF
title: >-
  Queue bar says "sending…" while the queue is idle, and a new submit can jump
  the queue
status: todo
priority: medium
labels:
  - chat
  - queue
  - ux
workstream: WS10
workstreamId: WS10-18
effort: medium
order: 123
created: '2026-11-27T15:51:02.825Z'
updated: '2026-11-27T15:51:02.825Z'
---
Split out of "Queued messages only send when their chat panel is open" (01M4KCGNYXJE7ZBFK4WF36K2GP). That card's main bug is fixed by `useQueueDrain` (`b6efbb1e`). These two issues came up in the same session and are still open.

## 1. "sending…" is an idle label
`src/renderer/src/components/chat/ChatQueueBar.vue` (around line 118) shows "sending..." whenever `hold === 'none' && !streaming`. That state means "idle, will drain", not "a send is in flight", so a stalled queue looks like it is sending.

**Fix:** show "sending…" only while a drained message is actually being sent (between `useQueueDrain` picking it up and the turn starting). The idle state should either say nothing or say it will send next.

## 2. A new submit can jump ahead of an older queued message
When messages are already queued, a fresh submit from the composer can be sent before them. Check the submit path in `src/renderer/src/composables/useChatSend.ts`: when a chat has queued items and is idle, a new submit should go to the back of the queue (or drain the queue first), never skip it.

## Acceptance
- With the queue idle and nothing being sent, the bar does not say "sending…".
- Queue A then B while a turn runs, then submit C after it ends: the send order is A, B, C.
- Unit tests next to `composables/__tests__/useQueueDrain.test.ts` cover both cases.
