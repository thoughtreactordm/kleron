---
taskId: 01M3HWA47W2B029QB6AG4KDWHF
title: Normalize filesystem IPC error handling and workspace boundary semantics
status: backlog
priority: high
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-4
order: 121
created: '2026-09-27T16:48:58.090Z'
updated: '2026-09-27T16:48:58.090Z'
---
Filesystem IPC handlers have type/runtime mismatches and throw raw errors across the IPC boundary. `fs:readFile` returns `null` when a file is missing, `src/preload/index.ts` then throws `Error("File not found: ...")`, while `src/preload/index.d.ts` types the result as `Promise<string>`. `fs:exists` calls `assertWithinWorkspace` and throws `Error("Path is outside the workspace")` instead of returning `false`. `findExistingProjectFile` (`src/renderer/src/utils/resolveProjectFilePath.ts`) currently works around this with `.catch(() => false)`, which also hides the real reason ("outside the workspace") from the user.

### Scope

- `src/main/ipc/filesystemHandlers.ts`:
  - `fs:exists` (~line 191) returns `false` instead of throwing when a path falls outside the workspace.
  - Reconcile `fs:readFile` (~line 135) and `fs:readFileBytes` (~line 144) so missing files are reported consistently.
- `src/main/services/projectState.ts`: expose a non-throwing boundary check alongside `assertWithinWorkspace`.
- `src/preload/index.ts` and `src/preload/index.d.ts`: align `fsReadFile` / `fsReadFileBytes` typing with runtime behaviour; rejections carry clear, user-meaningful messages.
- Drop the `.catch(() => false)` workaround in `findExistingProjectFile` once `fs:exists` no longer throws, and let `openFile` say when a path is outside the workspace.

### Acceptance

- [ ] `window.api.fsExists` returns `false` (and does not throw) for a path outside the workspace roots.
- [ ] `window.api.fsReadFile` runtime behaviour matches its declaration in `src/preload/index.d.ts`.
- [ ] Main-process filesystem handlers return clear, human-readable errors when validation or I/O fails.
- [ ] Filesystem errors reach the renderer as clean `Error` instances that `notifyError` formats well.
