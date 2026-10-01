---
taskId: 01M3VYWV27XGF7PK70PX9DCCDN
title: 'Prose: rich blocks — tables, callouts, math, mermaid'
status: backlog
priority: low
labels:
  - renderer
  - prose
  - tiptap
  - backlog
workstream: WS27
workstreamId: WS27-17
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
order: 128
created: '2026-10-01T14:46:32.771Z'
updated: '2026-10-01T14:46:32.771Z'
---
**Agent:** _tbd_ · Deferred from v1. Spec: [[spec-prose-panel]] (Out of scope).

**Goal:** Rich block types that round-trip to portable markdown: GFM tables with an editing UI, `> [!note]` callouts, `$…$` / `$$…$$` math, and rendered mermaid fences (source stays a fenced block).

### Notes
- Each block must pass the fidelity guard's fixture corpus before it is enabled, so files containing these constructs stop falling back to source mode.
- Check the artifact panel's mermaid rendering for reuse.
