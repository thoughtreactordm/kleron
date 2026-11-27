---
taskId: 01M4KCGNYXJE7ZBFK4WF36K2GP
title: Queued messages only send when their chat panel is open
status: done
priority: high
labels:
  - chat
  - queue
  - found-in-ws21-qa
  - alpha14
triageKind: bug
workstream: WS21
order: 47
created: '2026-10-10T17:07:06.333Z'
updated: '2026-11-27T15:50:49.928Z'
---
**Found in:** WS21 phase 3 QA, build 0.26.0-alpha14 (`91e0f267`).

**Symptom**
A message queued in a chat while its turn is streaming is not sent when that turn ends if the user has switched to another chat. It sits in the queue until the user returns to that chat. Observed with the T3 chat: it was queued, the user worked in a different chat, and it only sent after the user came back to the T3 chat.

**Expected**
Queued messages in every chat send when that chat's turn ends, whether or not the chat is the active one. With queues in several chats, none should need to be on screen.

**Root cause (from reading the source)**
- The only automatic drain is a falling-edge watcher on `convIsStreaming` inside the Chat panel, `src/renderer/src/components/panels/chat/Chat.vue` ~1826-1828:
  `watch(convIsStreaming, (streaming, wasStreaming) => { if (wasStreaming && !streaming) void drainQueue() })`
- `drainQueue` (~1759-1775) is reachable only from that watcher, `pushQueued` and `resumeQueue`.
- Switching chats unmounts the panel and its watcher, so a turn that ends while the chat is hidden is never noticed. When the panel is shown again the falling edge has already passed, so nothing triggers the drain.

**Suggested fix**
Queue state is already keyed per conversation in `chatStore` (`dequeueMessage`, `takeQueued`, `isQueuePaused`). Move the end-of-turn drain into the store or the main process so it runs for any conversation with a queue. Open question: whether `dispatchQueued` depends on state that exists only in the mounted panel.

**Related queue issues seen in the same session**
- `ChatQueueBar.vue` shows "sending..." whenever `hold === 'none' && !streaming`. That is an idle label, not an in-flight send, so a stalled queue looks like it is sending.
- A new submit can jump ahead of an older queued message.

**Repro**
1. In chat A, send a prompt that takes a while (e.g. a command that runs about 40 s) and queue a second message while it runs.
2. Switch to chat B before chat A's turn ends and stay there.
3. Wait for chat A's turn to end. The queued message does not send.
4. Switch back to chat A. It sends only now.

## Resolution (2026-11-27)

The main bug is fixed by `b6efbb1e`: `useQueueDrain` in `composables/useChatSend.ts` is mounted once in `App.vue` and drains every idle chat's queue, whether or not its panel is open (tests in `useQueueDrain.test.ts`). The two related queue issues moved to their own card, "Queue bar says sending… while the queue is idle, and a new submit can jump the queue". Closed in the 2026-11-27 ticket hygiene pass.
