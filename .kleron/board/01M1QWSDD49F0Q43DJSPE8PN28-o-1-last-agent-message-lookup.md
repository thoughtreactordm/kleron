---
taskId: 01M1QWSDD49F0Q43DJSPE8PN28
title: O(1) last-agent-message lookup
status: in-review
priority: medium
labels:
  - perf
  - chat
workstream: WS20
workstreamId: WS20-8
dependsOn:
  - 01M1QWRRX8QT7VEGHCQAHEYA8G
effort: medium
order: 4
created: '2026-09-05T04:21:21.955Z'
updated: '2026-09-06T20:53:30.141Z'
---
Tier 1.4 of [[spec-chat-performance]]. `isLastAssistantMessage` (`src/renderer/src/components/chat/AgentMessage.vue:129`) filters the entire conversation's messages array inside **every** agent-message component instance — O(n·m) across the thread on re-renders.

**Scope**
- Store-level `lastAgentMessageIdFor(convId)` (focused-projection accessor per convention), maintained on append/complete/hydrate/delete rather than derived by filtering.
- `AgentMessage.vue` compares `props.msg.id` against it — one Map read.

Touches `stores/chat.ts` message-mutation paths, hence serialized behind the delta-batching card.

**Acceptance**
- Behavior identical (last-agent-message affordances render on the right message after streaming, switching, and hydration); no full-array filter remains in `AgentMessage.vue`.
