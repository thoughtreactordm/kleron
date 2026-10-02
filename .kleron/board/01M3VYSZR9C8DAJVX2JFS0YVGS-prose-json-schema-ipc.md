---
taskId: 01M3VYSZR9C8DAJVX2JFS0YVGS
title: prose.json schema + IPC
status: in-review
priority: high
labels:
  - main
  - shared
  - ipc
  - prose
workstream: WS27
workstreamId: WS27-2
effort: medium
order: 1
created: '2026-10-01T14:44:59.270Z'
updated: '2026-10-01T16:48:56.839Z'
---
**Agent:** _tbd_ (effort: medium) · Git-tracked navigator state: pins, favorites, manual order. Spec: [[spec-prose-panel]] (D9, D10, D12, `prose.json` shape).

**Goal:** A main-process service that reads and writes `.kleron/prose.json` in the PM root, exposed via preload, and a renderer store that consumes it.

### Scope
- `src/shared/prose.ts`: `ProsePin`, `ProseConfig` (version 1), and the order-key helper `${rootId}:${folderRelPath}`.
- Main: load/save with **idempotent writes** (compare a content signature, no timestamp churn; see existing wiki/kanban writers). Handle a missing file (empty config), a malformed file (report once via the error strategy, don't overwrite), and external edits (watch and re-emit).
- Prune stale order entries and favorites on read (in memory; persist only on the next real mutation).
- Pins are `{ rootId, relPath }` within workspace roots only; reject paths that escape a root.
- IPC: `prose:get-config`, `prose:update-config` (or granular pin/unpin/favorite/setOrder), `prose:config-changed` event. Preload bridge + types.
- **Recent** docs: local per-project app state (not in `prose.json`), capped list.
- Unit tests for the order merge (ordered first, then alphabetical) and the pruning. Keep the tested module electron-free.

### Acceptance
- Pinning/unpinning and reordering round-trip through `prose.json`; re-saving an unchanged config writes nothing.
- Recent never appears in git.
