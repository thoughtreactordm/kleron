---
taskId: 01M3HWA47W2B029QB6AG4KDWHF
title: Normalize filesystem IPC error handling and workspace boundary semantics
status: todo
priority: high
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-4
order: 30
created: '2026-09-27T16:48:58.090Z'
updated: '2026-11-10T22:10:37.887Z'
---
Filesystem IPC handlers still throw raw errors across the IPC boundary and signal a missing file with `null`. `fs:readFile` and `fs:readFileBytes` return `null` when the file is missing. The preload wrappers (`src/preload/index.ts`, `fsReadFile` / `fsReadFileBytes`) turn that into `Error("File not found: ...")`, so the `Promise<string>` / `Promise<Uint8Array>` types in `src/preload/index.d.ts` now match the runtime. That part is done. What remains is the raw IPC contract and the message wording. `fs:exists` calls `assertWithinWorkspace` and throws `Error("Path is outside the workspace")` instead of answering. Electron wraps that as `Error invoking remote method 'fs:exists': ...`.

The renderer now depends on that throw. `lookupProjectFile` (`src/renderer/src/utils/resolveProjectFilePath.ts`) returns `{ path, reason: 'missing' | 'outside-workspace', searchedRoots }`. Its `probe()` helper catches the `fs:exists` rejection and matches `/outside the workspace/i` on the message. If `fs:exists` simply returned `false`, that regex would never fire and "outside the workspace" would be indistinguishable from "missing", so `openFile` could not tell the user which one it was.

### Scope

- `src/main/ipc/filesystemHandlers.ts` (line numbers as of 0.28.x):
  - `fs:exists` (~197) stops throwing for a path outside the allowed roots. Recommended: return a structured result such as `{ exists: boolean, reason?: 'outside-workspace' | 'no-workspace' }`. The alternative is a separate non-throwing boundary-check IPC (for example `fs:checkPath`), but that costs a second round trip per probe. Either way, drop the regex in `probe()`.
  - Reconcile `fs:readFile` (~141) and `fs:readFileBytes` (~150), which both return `null` for a missing file, so the raw IPC reports missing files one way. Keep the preload wrapper's thrown `Error` as the renderer-facing shape.
- `src/main/services/projectState.ts`: expose a non-throwing boundary check next to `assertWithinWorkspace` (~453). It must keep both of the throwing helper's behaviours:
  - Validate against `getLiveRoots()` (every live space, WS35), with relative paths resolved against the visible space root (`getWorkspaceRoots()[0]`, falling back to the first live root).
  - Allow files under `appRoots` (`allowAppRoot`).
  
  Build the throwing helper on top of the new check so there is one rule. `src/main/git/gitService.ts` and `src/main/ipc/projectHandlers.ts` also call `assertWithinWorkspace`. They are out of scope, and their behaviour and error text must not change.
- `src/preload/index.ts` and `src/preload/index.d.ts`: update the `fsExists` wrapper and type to the new result. Its only other renderer caller besides `probe()` is `useProseFiles.ts` (~93), which must be updated too.
- `src/renderer/src/utils/resolveProjectFilePath.ts`: `probe()` reads the structured result instead of catching and matching the message. Update `resolveProjectFilePath.spec.ts` (the "reports a path main refused as outside the workspace" case mocks a rejected `fs:exists` and needs to mock the new result) and keep `useEditorPanel.openFile.test.ts` passing.
- Readable errors for the other handlers in `filesystemHandlers.ts` that share the gate: `fs:writeFile`, `fs:ensureDir`, `fs:createFile`, `fs:createDir`, `fs:rename`, `fs:reveal` and `fs:duplicate`. Today they surface `Path is outside the workspace`, `No workspace is open`, or a raw `ENOENT`/`EACCES` from `fs`. The move, copy and staged-delete handlers (`fs:move`, `fs:copy`, `fs:stageDelete`, `fs:restoreStaged`, `fs:flushStaged`) go through `FileOpsService` (`src/main/services/fileOps.ts`, WS29), which already throws readable, per-file messages. Match that wording and tone rather than adding a second set of strings.
- Renderer callers that swallow `fsReadFile` errors with `.catch(() => '')`: `ChatDiffCard.vue` (~207), `useGitActions.ts` (~185, ~223), `useWorktreeActions.ts` (~113) and `reviewBridgeHandler.ts` (~48, ~98). Decide per caller whether a missing file is expected (a new or deleted file in a diff, so keep it quiet and say so in a comment) or a real failure such as a permissions error or an outside-workspace path (report it with `notifyError`).

### Acceptance

- [ ] `window.api.fsExists` does not throw for a path outside the live space roots plus app roots, and the result tells "outside the workspace" apart from "missing".
- [ ] `probe()` in `resolveProjectFilePath.ts` no longer matches on an error message, and `lookupProjectFile` still returns the correct `reason`. `resolveProjectFilePath.spec.ts` is updated.
- [ ] The non-throwing boundary check keeps live-root, visible-space-relative and `appRoots` semantics, and `gitService.ts` and `projectHandlers.ts` behave as before.
- [ ] `fs:readFile` / `fs:readFileBytes` report a missing file consistently, and `window.api.fsReadFile` still matches its declaration in `src/preload/index.d.ts`.
- [ ] Main-process filesystem handlers (read, write, create, rename, duplicate, reveal) return clear, human-readable errors when validation or I/O fails.
- [ ] Filesystem errors reach the renderer as clean `Error` instances that `notifyError` formats well.
- [ ] Each `.catch(() => '')` caller listed above is classified as expected-missing (quiet) or an error (reported).
