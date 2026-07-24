---
taskId: 01KXXPBY4HAX56SP4HAHE34ASC
title: 'LM-14 · Live run overlay (status, budget meter, kill switch)'
status: in-progress
priority: high
labels:
  - ui
  - renderer
  - runtime
workstream: WS13
workstreamId: WS13-17
dependsOn:
  - 01KXXP9RDFD50Q9QRQV3088CA9
  - 01KXXPB2E4D1N4WGSAGTB70ASN
effort: high
order: 2
created: '2026-07-19T17:21:48.176Z'
updated: '2026-07-24T14:51:23.048Z'
---
**Phase 5 — Live run UX (renderer). Makes loops legible instead of invisible.**

**Intent:** Overlay live run state onto the graph.

**Touch:** `OuroPanel` + `ouro/` components subscribing to the `loop:run-event` channel (LM-05).

**Show:** node status coloring (idle / running / awaiting-remote / paused / done / failed), active-edge highlight, iteration counter, **budget meter** (tokens/cost vs cap), a prominent **kill switch**, and a live trace list.

**AC:** starting a run animates node states in real time; the budget meter advances; the kill switch aborts the run.
