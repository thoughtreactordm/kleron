---
taskId: 01M8R2N1H71N2P8R2742ADBTYY
title: 'Decompose SquadHost.ts + squadMain.ts (scheduling, asks, polling, allowance)'
status: todo
priority: low
labels:
  - hardening
  - modularity
  - gated
workstream: WS47
workstreamId: WS47-5
workstreamDependsOn:
  - WS43
dependsOn:
  - 01M8R2MBPKMXVTQ5T5TAYKJN9P
blocked: true
order: 2
created: '2026-12-01T05:53:42.949Z'
updated: '2026-12-06T18:32:41.757Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B4, last bullet (placeholder `MOD-5`).

**Gated on WS43 v1 merging.** WS43 edits `SquadHost.ts` and `kleron-tools/kanban.ts`. Don't start until v1 lands, or rebase cleanly on `ws43/integration`.

## Scope
Split `SquadHost.ts` (1,628 LOC) and `squadMain.ts` (1,046 LOC) along four seams before it grows into the next `RunEngine`:
- scheduling and pumping
- the ask/hand-back flow
- PR/review polling
- allowance accounting

Also standardize the `ipcMain.handle` registrations left in `squadMain.ts` / `squadThreadsMain.ts` on the typed contract from `MOD-1`.

## Done when
A Squad job dispatches, asks, hands back and polls a PR exactly as before. No file is over 1,000 LOC. Lint, typecheck and tests pass.
