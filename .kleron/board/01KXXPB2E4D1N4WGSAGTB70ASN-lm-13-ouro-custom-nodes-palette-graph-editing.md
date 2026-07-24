---
taskId: 01KXXPB2E4D1N4WGSAGTB70ASN
title: LM-13 · Ouro custom nodes + palette + graph editing
status: in-review
priority: high
labels:
  - ui
  - renderer
  - panel
workstream: WS13
workstreamId: WS13-14
dependsOn:
  - 01KXXP9YQPGNYTRMWG883W3BKG
  - 01KXXP8X1KTXE73MXE07VYP5R1
effort: high
order: 11
created: '2026-07-19T17:21:19.812Z'
updated: '2026-07-24T12:18:28.848Z'
---
**Phase 4 — Canvas (renderer).**

**Intent:** Make the graph editable — a node per type, a palette, edges, per-node config, and persistence.

**Touch:** new `src/renderer/src/components/panels/ouro/` node components + `OuroPanel` wiring.

**Node types:** Task, Guard, Branch, LoopBack, BoardSource, Human, Notify. A node toolbox/palette to add them; edge drawing; a node **inspector** for per-node config (prompt, guard spec, executor — see LM-19). Load/save graph via LM-05 IPC.

**AC:** build a graph from the palette, connect edges, configure nodes, save to `.kleron/loops/*.ouro.json`, reload identical.
