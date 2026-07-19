---
taskId: 01KVDZAFXSM5JCMG8KSRA77B9X
title: Agent/Chat Kanban Assignment
status: backlog
priority: medium
labels: []
workstream: WS1
workstreamId: WS1-15
effort: high
order: 60
created: '2026-06-18T18:19:03.480Z'
updated: '2026-06-18T18:24:34.999Z'
---
It might be a good idea to add a new field to kanban cards that can allow agents within chats to assign a kanban card to their chat session via conversation ID.

This would serve two primary purposes:
  1. Linking a card to a working session, much like we do with kick-off cards in worktrees, showing the card in progress with a spinning icon; additionally, maybe a way to click in to the assigned chat (now that we have multi-chat panels)
  2. Creating a "checkout" of sorts, where disparate agents won't cross streams and work on each other's cards, and therefore gain the context of what other disparate agents are "working on".

Once an agent has placed a card In Review, they are passing off the assignment to the user and should be removed. Only if explicitly stated should the card be reassigned once its In Review.
