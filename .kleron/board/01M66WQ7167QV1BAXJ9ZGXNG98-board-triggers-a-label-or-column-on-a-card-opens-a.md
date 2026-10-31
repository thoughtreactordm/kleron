---
taskId: 01M66WQ7167QV1BAXJ9ZGXNG98
title: >-
  Board triggers: a label or column on a card opens a request under the matching
  directive
status: in-review
priority: medium
labels:
  - familiar
  - kanban
  - p3
workstream: WS31
workstreamId: WS31-77
dependsOn:
  - 01M66WPYQBWHT04VZ3YDZX5VF6
effort: medium
order: 41
created: '2026-10-30T17:11:33.667Z'
updated: '2026-10-31T00:43:17.307Z'
---
Spec: [[spec-familiar-p3]] §4.4 (`board`). Open question 1 (trust of board triggers) is settled on this card; default is untrusted.

## Change
- `DirectiveMatch` gains `board?: { labels?: string[]; columns?: string[] }`. The directive form gets a "Board triggers" field: labels and/or columns from the access's board.
- The `board` event source subscribes to `KanbanService` change events for the access's project (no polling). A card that **gains** a matching label or **enters** a matching column opens one request (`kind: 'card-labelled' | 'card-moved'`, key `card:<taskId>:<rule>`), filed explicitly to the matching directive (match rules come before Jev), with the card pinned.
- The card body reaches the prompt fenced as data. If more than one directive matches, the request goes to filing (rules → Jev → Sidekick) with the untrusted cap.
- Removing the label or moving the card out before the request starts withdraws it.
- Cards a chat or Familiar already holds don't trigger.

## Acceptance
- Adding the label `familiar` (matched by a directive) to a card opens one request under that directive with the card pinned; re-adding later opens a new one, a second edit while open doesn't.
- Lint, typecheck and tests pass.
