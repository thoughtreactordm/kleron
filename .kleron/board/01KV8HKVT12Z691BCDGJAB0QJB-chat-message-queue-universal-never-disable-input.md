---
taskId: 01KV8HKVT12Z691BCDGJAB0QJB
title: Chat message queue (universal — never disable input)
status: backlog
priority: high
labels:
  - renderer
  - chat
  - queue
workstream: WS10
workstreamId: WS10-4
effort: high
order: 12
created: '2026-06-16T15:43:18.337Z'
updated: '2026-06-16T15:43:18.337Z'
---
**Agent:** _tbd_ (effort: high) · Input always enabled; messages queue while a turn runs and flush on completion.

**Goal:** Decouple input availability from turn execution. Users type anytime; queued messages send sequentially when the prior turn completes. Never disable input.

### Scope
- `src/renderer/src/stores/chat.ts:36-100` — add per-conversation `messageQueue` to ConversationState.
- `src/renderer/src/stores/chat.ts:265-268` — `isStreaming` exists; add a queue-draining flag.
- `src/renderer/src/components/panels/chat/Chat.vue:308-324` — change `UChatPrompt :disabled` from `isStreaming || isReplayingHistory` to always-enabled.
- `Chat.vue:1005-1100` — refactor `onSubmit`: enqueue, then if no turn running, dequeue + kickoff.
- Add `processQueue(convId)`; hook turn-complete (agent:complete / turn:end via StreamParserService) to drain.

### Verify
- Input stays enabled while agent responds; rapid sends queue; queued msgs send in order after completion.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Blocks the interrupt card (20b). Push → in-review. Context: [[pre-1-0-backlog-triage]].
