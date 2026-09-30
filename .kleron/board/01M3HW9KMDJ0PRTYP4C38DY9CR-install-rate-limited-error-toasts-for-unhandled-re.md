---
taskId: 01M3HW9KMDJ0PRTYP4C38DY9CR
title: >-
  Install rate-limited error toasts for unhandled rejections and Vue runtime
  errors
status: backlog
priority: high
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-1
order: 118
created: '2026-09-27T16:48:41.083Z'
updated: '2026-09-27T16:48:41.083Z'
---
Unhandled promise rejections and Vue component errors currently log to diagnostics buffers and DevTools, but give the user no visible feedback when an interaction dies. This card wires unhandled rejections and Vue runtime errors in `install.ts` to `notifyError` (`src/renderer/src/utils/notifyError.ts`, added in `fix/chat-file-open-errors`), rate-limits and dedupes rapid failures, filters out known benign noise, links directly to the diagnostics log, and disables toasts during development HMR updates.

### Scope

- `src/renderer/src/diagnostics/install.ts`:
  - Wire `window.addEventListener('unhandledrejection')` (~line 438) to trigger `notifyError` with the rejection reason.
  - Wire `app.config.errorHandler` (~line 517) to trigger `notifyError` with the failed component name, lifecycle hook, and error message.
  - Add an ignore filter for benign or noisy rejections: `AbortError` / cancelled fetches, `ResizeObserver loop completed with undelivered notifications`, and `ResizeObserver loop limit exceeded`.
  - Suppress toasts during Vite HMR reloads.
  - Include an action button on unhandled error toasts to open or inspect the diagnostics log.

### Acceptance

- [ ] Unhandled promise rejections trigger a `notifyError` toast displaying the error summary.
- [ ] Vue component errors caught by `app.config.errorHandler` trigger a `notifyError` toast identifying the failing component.
- [ ] Aborted fetch requests and ResizeObserver loop notifications are ignored without generating toasts.
- [ ] Vite HMR updates in development mode do not emit error toasts.
- [ ] Cascading or repeated identical errors are rate-limited and deduplicated within the 3-second window.
- [ ] Unhandled error toasts provide an action to inspect the diagnostics log.
