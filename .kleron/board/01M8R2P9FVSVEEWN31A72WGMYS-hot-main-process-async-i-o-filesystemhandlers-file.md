---
taskId: 01M8R2P9FVSVEEWN31A72WGMYS
title: >-
  Hot main-process async I/O: filesystemHandlers, fileOps, SquadMemory,
  gitConfigGuard
status: backlog
priority: medium
labels:
  - hardening
  - perf
workstream: WS48
workstreamId: WS48-3
order: 76
created: '2026-12-01T05:54:23.865Z'
updated: '2026-12-01T05:54:23.865Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream C → C2, first bullet (placeholder `PRF-3`, decision D7). Doesn't depend on WS43.

## Scope
Convert the hot sync calls (out of 352 `fs.*Sync`/`execFileSync` total) to `fs.promises` / async `execFile`:
- `src/main/ipc/filesystemHandlers.ts`: `readDirectory`, `readFile`, `readFileBytes`, `writeFile`, `rename`, `duplicate`, and the screenshot/attachment writes
- `fileOps.ts`
- `SquadMemory.ts`
- `gitConfigGuard.ts` (`execFileSync` → `execFile`)

Keep the error contracts and workspace boundary checks from WS26 intact.

## Done when
0 `fs.*Sync` in `filesystemHandlers.ts` and `fileOps.ts`. Explorer, Editor save/rename/duplicate and attachments work. Lint, typecheck and tests pass.
