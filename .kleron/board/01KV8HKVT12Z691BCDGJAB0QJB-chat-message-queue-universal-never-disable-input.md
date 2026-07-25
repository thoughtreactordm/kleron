---
taskId: 01KV8HKVT12Z691BCDGJAB0QJB
title: Chat message queue (universal — never disable input)
status: in-review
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
updated: '2026-07-25T18:21:26.249Z'
---
**Agent:** claude-opus-5 (effort: high) · Input always enabled; messages queue while a turn runs and flush on completion.

**Goal:** Decouple input availability from turn execution. Users type anytime; queued messages send sequentially when the prior turn completes. Never disable input.

### Scope
- `src/renderer/src/stores/chat.ts` — added `messageQueue`, `queuePaused`, `queueDispatching` to ConversationState, with FIFO accessors (`enqueueMessage` / `dequeueMessage` / `takeQueued` / `removeQueued` / `clearQueue`).
- `src/renderer/src/components/panels/chat/Chat.vue` — `UChatPrompt :disabled` is now `chatStore.isReplayingHistory` only.
- `Chat.vue` — `onSubmit` split into `composeQueued` (resolves context cards, professor guidance, GIF, retry payload at Enter) and `dispatchQueued` (git baseline, user bubble, persist, kickoff). Both immediate and queued sends run identical logic.
- Drain hooked to the `convIsStreaming` false transition — brand-agnostic, covers natural completion, error, idle timeout and session death.
- New `src/renderer/src/components/chat/ChatQueueBar.vue` above the composer.

### Implemented (merged to main: 6d40e53, be75861)
- **Context is resolved at Enter, not at drain** — a queued message sends what was pinned when it was typed, not whatever the context tray holds later.
- **Stop pauses the queue** rather than firing the backlog at the agent, which would defeat the stop. Queued text is never discarded; the bar shows a Resume action.
- **Single-dispatch claim** (`beginQueueDispatch` / `endQueueDispatch`) stops two Chat panels bound to one conversation from draining it concurrently.
- Queued dispatches skip the fresh-mode / create-conversation branches — a queued message belongs to the thread it was typed in.
- Setting `chat.queue.autoSend` (default on; off holds messages until sent by hand), Settings → Chat control, settings-search entry.
- Palette: "Chat: Clear Message Queue". 8 store tests in `chat.queue.test.ts`.

### Verify
- `npm run lint && npm run typecheck` — clean. 653/655 tests pass; the 2 failures (`KanbanService`, `adapters`) are red on main independently of this work.
- **Outstanding — needs a human at the GUI:** input stays enabled while the agent responds; rapid sends queue; queued messages send in order after completion.

### Lifecycle / sign-off
Merged to main, awaiting GUI verification. Blocks the interrupt card (WS10-6), which shipped alongside. Context: [[pre-1-0-backlog-triage]].
