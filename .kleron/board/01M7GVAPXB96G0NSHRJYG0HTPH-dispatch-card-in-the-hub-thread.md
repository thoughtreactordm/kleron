---
taskId: 01M7GVAPXB96G0NSHRJYG0HTPH
title: Dispatch card in the Hub thread
status: in-review
priority: medium
labels:
  - p3
workstream: WS35
workstreamId: WS35-25
dependsOn:
  - 01M7GVAHDS4B16EC9GXANP0AAZ
order: 27
created: '2026-11-16T00:15:21.513Z'
updated: '2026-11-16T01:44:56.510Z'
---
P3-d in [[spec-hub]] (H35).

When the Hub chat calls `kleron_space_dispatch`, render a dispatch card in the Hub thread showing:
- the target space and the prompt summary;
- **live** status: running, needs you, done or failed;
- an **Open** button that switches to the space and focuses the dispatched chat.

Drive the status from the dispatched chat's turn state and attention (`useChatAttention`, keyed by `spaceOfConversation`), not polling. Follow the existing tool-result card patterns in chat (diff and plan cards) and use Nuxt UI primitives. Nothing injects a turn into the Hub chat; the agent reads the outcome via `kleron_space_result` when asked.

**Done when** a dispatch shows a card that updates through to done without a reload and opens the right chat.
