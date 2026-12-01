---
taskId: 01M8R2MBPKMXVTQ5T5TAYKJN9P
title: >-
  Typed IpcContract, domain-split src/preload/domains/*, derived index.d.ts &
  preload contract tests
status: in-review
priority: high
labels:
  - hardening
  - ipc
workstream: WS47
workstreamId: WS47-1
dependsOn:
  - 01M8R2KPREB9G2RDBE80M7MS93
order: 7
created: '2026-12-01T05:53:20.593Z'
updated: '2026-12-01T16:32:06.806Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B1 (placeholder `MOD-1`, decisions D3, D10).

**Serialized: this card is the sole owner of `src/preload/` while it runs.** It starts after WS46's WS31 deletion (`HYG-2`) removes the 68 dead preload methods.

## Scope
- `src/shared/ipc/contract.ts`: typed `IpcInvokeMap`, `IpcSendMap` and `IpcEventMap`, plus thin wrappers (`handleIpc`, `invokeIpc`, `onIpc`).
- Split `src/preload/index.ts` (2,122 LOC) into domain modules under `src/preload/domains/*`, spread onto the **flat** `api` object. The `window.api.*` surface stays as is, so none of the 143 renderer callers change.
- Derive `Window['api']` from `typeof api`. This removes the 1,257 hand-mirrored LOC in `src/preload/index.d.ts`, 379 raw channel strings, 378 `as Promise<...>` casts and 263 inline `import()` types.
- Standardize or relocate the 43 `ipcMain.handle` calls outside `src/main/ipc/` (`squadMain.ts`, `squadThreadsMain.ts`, `PopoutWindowManager.ts`, `formatterHandlers.ts`, `noctalia.ts`).
- Vitest preload contract tests in `src/preload/__tests__/`: every channel in the contract has a main handler and a preload entry, arguments are forwarded, and return types align.

## Done when
0 `as Promise<...>` casts in preload, `index.d.ts` derived from `typeof api`, contract tests pass, and lint, typecheck and tests pass.
