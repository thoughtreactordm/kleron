---
taskId: 01M808DWBA81BHC25XEXK10654
title: Agent To Do column and Jev routing with the ask-once fallback
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - kanban
workstream: WS37
workstreamId: WS37-5
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: high
order: 1
created: '2026-11-21T23:52:53.352Z'
updated: '2026-11-22T03:06:57.730Z'
---
[[spec-familiar-squad]] §3 (R5, R6, R9, R10, U4). Mock: `scripts/mocks/squad` Board tab.

## Do
- **The column:** a new `agent-todo` column, "Agent To Do", between To Do and In Progress. New boards get it; existing boards get it added once, idempotently (`kleron-pm-files-tracked`).
- **Routing:** when a card enters Agent To Do, a Jev typed choice picks the Familiar.
  - It's given the card (title, body, labels, workstream) and each switched-on Familiar's `outcome` line.
  - It returns `{ familiar, confidence, reason }`.
  - At or above `squad.routingConfidence`, the card is claimed. Below it, a `route` ask offers the top two.
  - No rules or match config (R6).
- **Claimed cards** show `KanbanCard`'s existing Familiar assignee chip ("Vivi · next up") with the reason as its tooltip (U4). An unrouted card shows "Routing…". A card waiting on you shows "Asked you: Cid or Vivi".
- **Pickup:** a claimed card waits until its Familiar is free under the caps. It then moves to In Progress with the avatar, and the host starts its job.
- **Override:** dragging a card onto a Familiar's avatar on the card assigns it directly. Dropping onto the strip tile comes with the strip tiles card.
- **Memory:** your routing answer is kept, to feed memory once P2 lands.

## Done when
- Dropping a card into Agent To Do routes it, shows the chip and the reason, and starts the job when the Familiar is free.
- A low-confidence card raises one ask and waits.
- Existing boards gain the column exactly once.
