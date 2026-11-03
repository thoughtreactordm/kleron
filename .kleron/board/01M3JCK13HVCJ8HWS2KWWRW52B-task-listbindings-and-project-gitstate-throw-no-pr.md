---
taskId: 01M3JCK13HVCJ8HWS2KWWRW52B
title: >-
  task:listBindings and project:gitState throw "No project/workspace is open"
  IPC errors
status: in-review
priority: low
labels:
  - bug
  - diagnostics
  - tasks
  - follow-up
triageKind: bug
order: 0
created: '2026-09-27T21:33:27.004Z'
updated: '2026-11-03T22:15:50.608Z'
---
Found in prod-build QA (2026-09-27). Present in main 0.23.2 (B0), `0-24-0-integration` (B1) and B2, so it isn't from a recent change. Seen again in dev logs on 2026-10-26, along with a matching `project:gitState` error (section 2).

### 1. `task:listBindings`

#### Symptoms
Every launch logs, before any project is open:

```
Error occurred in handler for 'task:listBindings': Error: No project is open — cannot manage task bindings.
    at requireProject (…/out/main/index.js)
```

`taskBindingsStore.init()` → `load()` runs at boot from `App.vue:426`, including on `/welcome`. The handler throws when no project is open, so Electron logs it as an unhandled IPC error. The renderer catches it and sets `[]`. Nothing breaks, but it adds an `Error` line to every log and hides real errors. `RepoSwitcher.vue:521` (`refreshBindings` on mount) is a second unguarded caller.

#### Where
- Handler: `src/main/ipc/taskBindingHandlers.ts:30` (`ipcMain.handle('task:listBindings', () => listTaskBindings(requireProject()))`, `requireProject` at line 16)
- Preload: `taskListBindings` in `src/preload/index.ts`

#### Fix
Return `[]` from `task:listBindings` when `getProjectPath()` is null, which matches `wiki:list` / `kanban:listCards` (`WikiService.ts:134`, `KanbanService.ts:209`). Bind and unbind keep throwing. Doing this in the handler covers both callers. A renderer-only guard would not stop the main-process log line.

### 2. `project:gitState`

#### Symptoms
```
Error occurred in handler for 'project:gitState': Error: No workspace is open
    at assertWithinWorkspace (…/out/main/index.js)
[projectGit] git state check failed: … No workspace is open  (src/stores/projectGit.ts:68)
```

The only caller is `projectGit.check(project)`, which runs on `onProjectOpen` (`src/renderer/src/stores/projectGit.ts:109-119`). So this fires when `check` runs while `getWorkspaceRoots()` is empty, for example during a switch, or with a restored workspace whose folders are all unavailable (`projectState.ts:63-67`). It does not come from a project-less `/welcome`. There is no toast; `isRepo` stays `null` (fail-open, and the send-time guard still fails closed).

#### Where
- Handler: `src/main/ipc/projectHandlers.ts:74`
- Guard: `assertWithinWorkspace` in `src/main/services/projectState.ts:206`

#### Fix
Do what `git:status` does (`gitHandlers.ts:126`, never throws): when `getWorkspaceRoots()` is empty, return `{ isRepo: false }` instead of calling `assertWithinWorkspace`. Keep the assertion on `project:initGit`, which is a write.

### Acceptance
- [ ] `task:listBindings` returns an empty list when no project is open; the other task-binding handlers keep throwing.
- [ ] A fresh launch to the welcome screen logs no `task:listBindings` error.
- [ ] `project:gitState` with no workspace roots returns a result instead of throwing, and `projectGit.check` logs no `console.error` on a project switch.
