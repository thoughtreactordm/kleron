---
taskId: 01M91C4GMTWKQC2DWZNCYJANBX
title: Card kickoff leaves the chat's composer on the wrong agent
status: todo
priority: medium
labels:
  - bug
  - kickoff
workstream: WS10
workstreamId: WS10-20
order: 130
created: '2026-12-04T20:32:37.016Z'
updated: '2026-12-04T20:32:37.016Z'
---
A card kickoff runs on the card's agent and effort, but the new chat's composer still shows the globally selected agent. Seen in the WS43-12 harness: a planning chat ran on Sonnet 4.6 (the card's agent) while its composer showed Opus 4.7. A follow-up typed into that chat goes to the composer's agent, not the one that ran the kickoff.

**Cause:** `kickoffCard` in `src/renderer/src/composables/useKickoff.ts` calls `chatStore.ensureConversation(...)` and starts the stream with `agent.model` and `effort`, but never seeds the conversation's composer state. `Chat.vue` does this for new chats (`setComposerAgent(newId, agent)` and `setComposerEffort(newId, …)`, around lines 1309 and 1480); kickoff skips it.

**Fix:** after `ensureConversation`, call `chatStore.setComposerAgent(conversationId, agent)` and `chatStore.setComposerEffort(conversationId, effort)`. This covers every `kickoffCard` caller: the card menu, the palette's kick-off command and the squad-off planning chat (WS43-12).

**Done when:**
- After a kickoff on an agent other than the selected one, the chat's composer shows the kickoff's agent and effort, and a follow-up turn runs on them.
- The global selection for other chats is unchanged.
- There is a unit test in `src/renderer/src/stores/__tests__/kickoffCard.test.ts`.
