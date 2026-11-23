---
taskId: 01M835W07WMP3849RQNVT9JQ1B
title: >-
  Jev routing learns from your answers: few-shot from squad_routes, threshold
  0.67
status: todo
priority: medium
labels:
  - familiar
  - squad
  - p2
  - kanban
workstream: WS37
workstreamId: WS37-20
effort: medium
order: 103
created: '2026-11-23T03:05:53.657Z'
updated: '2026-11-23T03:05:53.657Z'
---
[[spec-familiar-squad]] §3 (R6, R10, U29, U38).

## Do
- **Few-shot (U29):** Jev's routing prompt gets your last N answered `squad_routes` rows (`by: 'you'`) as examples: card title, labels and workstream, mapped to the Familiar you picked.
  - Keep N small (around 10) and newest first.
  - No new memory type and no new scope.
- **Threshold (U38):** change the `familiar.squad.routingConfidence` default from 0.7 to 0.67. Keep its description in the Squad tab accurate.

## Done when
- After you answer a routing ask, a similar card routes to the same Familiar without asking again. Cover this with a test on the prompt builder.
- The default reads 0.67 in Settings.
