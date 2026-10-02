---
taskId: 01M3JCK13HVCJ8HWS2KWWRW52B
title: 'task:listBindings throws "No project is open" at every startup'
status: triage
priority: low
labels:
  - bug
  - diagnostics
  - tasks
  - follow-up
triageKind: bug
order: 4
created: '2026-09-27T21:33:27.004Z'
updated: '2026-09-27T21:33:27.004Z'
---
Found in prod-build QA (2026-09-27). Present in main 0.23.2 (B0), `0-24-0-integration` (B1) and B2, so it isn't from a recent change.

### Symptoms
Every launch logs, before any project is open:

```
Error occurred in handler for 'task:listBindings': Error: No project is open — cannot manage task bindings.
    at requireProject (…/out/main/index.js)
```

The renderer asks for task bindings on mount. The handler throws when no project is open, so Electron logs it as an unhandled IPC error. Nothing breaks, but it adds an `Error` line to every log and hides real errors.

### Where
- Handler: `src/main/ipc/taskBindingHandlers.ts:30` (`ipcMain.handle('task:listBindings', () => listTaskBindings(requireProject()))`, `requireProject` at line 16)
- Preload: `src/preload/index.ts:1105`

### Acceptance
- [ ] `task:listBindings` returns an empty list when no project is open (a list read needs no project; the other task-binding handlers can keep throwing), **or** the renderer waits for a project before asking.
- [ ] A fresh launch to the welcome screen logs no `task:listBindings` error.
