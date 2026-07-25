---
taskId: 01KV8HM27WT4TWNWBMWTHP63FD
title: Pinning suffices as a prompt (hybrid hint chip)
status: in-progress
priority: medium
labels:
  - renderer
  - chat
  - context-cards
  - ux
workstream: WS10
workstreamId: WS10-5
effort: medium
order: 2
created: '2026-06-16T15:43:24.924Z'
updated: '2026-07-25T19:48:23.789Z'
---
**Agent:** _tbd_ (effort: medium) · Hybrid: silent default behavior + a subtle editable hint chip showing inferred intent. All pinnable types with per-type defaults.

**Goal:** A pinned context card carries implicit intent so users needn't type "work this card". Show an inferred intent as an editable hint chip; user can customize or omit.

### Scope
- `src/renderer/src/components/chat/ContextCardChip.vue:1-100` — add an inline editable hint chip showing the inferred verb.
- New constant `CARD_INTENT_DEFAULTS`: card→"work this card", doc→"reference this", file→"review this", error→"fix this", image→"analyze this".
- `src/renderer/src/stores/contextCards.ts:1-133` — add optional `hint?: string` to ContextCard; default to per-type hint.
- `src/renderer/src/components/panels/chat/Chat.vue:997-1003` — on send with pinned cards, prepend hint only if it differs from default (keep prompts clean).
- `contextCards.ts:24-42` (`formatCard`) — include the intent in the formatted block.

### Verify
- Pinned card shows subtle hint chip (per-type default); editable inline; send prepends non-default hints.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Ties into card-aware MCP reinforcement. Push → in-review. Context: [[pre-1-0-backlog-triage]].
