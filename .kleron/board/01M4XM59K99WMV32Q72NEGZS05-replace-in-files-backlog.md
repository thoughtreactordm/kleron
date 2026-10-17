---
taskId: 01M4XM59K99WMV32Q72NEGZS05
title: Replace in files (backlog)
status: backlog
priority: low
labels:
  - explorer
  - search
  - backlog
workstream: WS29
workstreamId: WS29-13
dependsOn:
  - 01M4XM57ECBNWVMZKE4WYK6JWF
order: 161
created: '2026-10-14T16:33:06.151Z'
updated: '2026-10-14T16:33:23.044Z'
---
Spec: [[spec-explorer-overhaul]] (D7, backlogged).

Add a replace field to the Search tab, with per-match and replace-all actions. Apply edits through the editor/code store so open dirty buffers stay consistent. Replace-all needs a single undo (or a staged snapshot) and a preview of the affected files. Design this when the Search tab has shipped.
