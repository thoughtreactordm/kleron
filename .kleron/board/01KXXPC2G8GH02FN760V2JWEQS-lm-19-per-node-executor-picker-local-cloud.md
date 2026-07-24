---
taskId: 01KXXPC2G8GH02FN760V2JWEQS
title: LM-19 · Per-node executor picker (local / cloud)
status: in-progress
priority: medium
labels:
  - ui
  - renderer
  - remote
workstream: WS13
workstreamId: WS13-18
dependsOn:
  - 01KXXPB2E4D1N4WGSAGTB70ASN
  - 01KXXPB92SNXBMFCDG5H85MQH7
  - 01KXXPBDXPGFJDFJ6JET6DXKEY
effort: low
order: 3
created: '2026-07-19T17:21:52.647Z'
updated: '2026-07-24T16:58:00.247Z'
---
**Phase 6 — Remote (renderer). The "option to use remote" surface.**

**Intent:** Let each Task node independently choose its executor; default local (keeps orchestration/gates local).

**Touch:** node inspector (LM-13) dropdown + executor registry (LM-06).

**Options:** local CLI (brand) · local model (delegate) · Claude cloud · Codex cloud.

**AC:** switching a node's executor changes where that node runs; default stays local; selection persists in the saved graph.
