---
taskId: 01M3HW9RRFNWC1MPRFT2SYV5ZW
title: Audit and handle fire-and-forget promises in renderer user actions
status: backlog
priority: high
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-2
order: 119
created: '2026-09-27T16:48:46.332Z'
updated: '2026-09-27T16:48:46.332Z'
---
Many click, keydown, and template event handlers call asynchronous operations with `void somePromise()` or leave them un-awaited without handling rejections. When the action fails, the promise rejects silently and the interface looks dead. This card audits user-triggered async handlers across the renderer and routes failures to `notifyError` (`src/renderer/src/utils/notifyError.ts`).

`useEditorPanel().openFile` already reports its own failures and never rejects (`fix/chat-file-open-errors`), so its callers are covered. Use it as the model: a callee that owns its failure reporting may be called with `void`; everything else must catch.

### Scope

- Click and keydown handlers across `src/renderer/src/components/` and `src/renderer/src/composables/` that `void` async operations (e.g. panel toggling, git checkout, agent kickoff, clipboard write, file deletion).
- Template event bindings across Vue components invoking async methods without a local try/catch or `.catch()`.
- Route caught rejections to `notifyError({ title, error })` with context describing what failed. Where a callee is shared by many handlers, prefer moving the reporting into the callee (as `openFile` does) over wrapping every caller.

### Acceptance

- [ ] Click and keydown handlers across the renderer handle promise rejections instead of discarding them with `void`.
- [ ] Template event bindings calling async operations catch and report errors.
- [ ] Any failed user interaction surfaces a toast describing what failed and why rather than failing silently.
- [ ] The AGENTS.md "Error Handling" rule holds for every audited handler.
