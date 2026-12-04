---
taskId: 01M8JR0P5NTB6RW8Y2VENQ0HAG
title: Spec pickers in card editor + workstream form; spec-section context injection
status: in-review
priority: medium
labels:
  - v1
  - spine
  - ui
workstream: WS43
workstreamId: WS43-5
dependsOn:
  - 01M8JR06EKS53WE9T2C6697WWR
order: 3
created: '2026-11-29T04:11:38.035Z'
updated: '2026-12-03T22:46:00.416Z'
---
Spec: [[spec-spec-to-ship]] §v1 A, Editing and Agent context (K5, K34).

Let the owner set spec links by hand, and give agents the cited section.

- Workstream form: a `spec` doc picker (`UInputMenu`, wiki doc search).
- Card editor and quick-edit chips: a `specRef` picker. Pick a doc (defaulting to the workstream's spec), then an anchor from its decision ids and headings. Picking a heading with no id calls `ensureAnchor` (WS43-2).
- The card read view shows the cited section's title as a link that opens the wiki at the anchor.
- Agent context (K34): kickoff (`useKickoff.ts`) and `kleron_task_status` include the resolved spec section excerpt, plus the plan section when `plannedFrom` is set. Keep it bounded, and point to `kleron_wiki_read` for the full doc. Leave a seam for the one-line ticket marker (post-v1, I).
