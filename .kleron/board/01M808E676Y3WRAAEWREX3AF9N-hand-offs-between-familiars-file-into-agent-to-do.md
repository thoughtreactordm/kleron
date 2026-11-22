---
taskId: 01M808E676Y3WRAAEWREX3AF9N
title: 'Hand-offs between Familiars: file into Agent To Do, depth of one'
status: in-review
priority: medium
labels:
  - familiar
  - squad
  - p1
workstream: WS37
workstreamId: WS37-7
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
  - 01M808DWBA81BHC25XEXK10654
effort: medium
order: 0
created: '2026-11-21T23:53:03.460Z'
updated: '2026-11-22T03:34:01.451Z'
---
[[spec-familiar-squad]] R32, R33, R34. Mock: `scripts/mocks/squad` Board tab (WS9-8), `squad2` Inside a job tab.

Familiars coordinate through shared work, never through messages.

## Do
- **Filing:** a squad job files cross-domain work as a card in Agent To Do. The card carries provenance (Familiar, origin card or job, a job chat link) and renders as "Filed by Vivi · from WS9-4". It routes like any card. A Familiar never picks the recipient.
- **Depth of one:** a card filed from a job that itself came from a hand-off can't be handed off again. That attempt becomes an ask instead.
- **Context:** the receiving job's brief includes the originating job's checkpoint summary. Familiars read shared state (board, wiki, PRs, job chats). There are no Familiar-to-Familiar questions.
- **In the job chat:** a hand-off shows as a compact line ("Filed WS9-8 … · Routed to Cid").

## Done when
- A Vivi job files a PM card that routes to Cid, with provenance on the card and the origin summary in Cid's brief.
- A second-level hand-off becomes an ask.
