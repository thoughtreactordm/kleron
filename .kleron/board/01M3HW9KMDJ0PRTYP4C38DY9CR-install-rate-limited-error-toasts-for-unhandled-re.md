---
taskId: 01M3HW9KMDJ0PRTYP4C38DY9CR
title: >-
  Install rate-limited error toasts for unhandled rejections and Vue runtime
  errors
status: todo
priority: high
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-1
order: 27
created: '2026-09-27T16:48:41.083Z'
updated: '2026-11-10T22:10:37.837Z'
---
Unhandled promise rejections and Vue component errors currently log to diagnostics buffers and DevTools, but give the user no visible feedback when an interaction dies. This card wires unhandled rejections and Vue runtime errors in `install.ts` to `notifyError` (`src/renderer/src/utils/notifyError.ts`, added in `fix/chat-file-open-errors`), rate-limits and dedupes rapid failures, filters out known benign noise, links directly to the diagnostics log, and disables toasts during development HMR updates.

### Scope

- `src/renderer/src/diagnostics/install.ts`:
  - Wire `window.addEventListener('unhandledrejection')` (~line 451) to trigger `notifyError` with the rejection reason.
  - Wire `window.addEventListener('error')` (~line 450) the same way, for uncaught script errors.
  - Wire `app.config.errorHandler` (~line 530) to trigger `notifyError` with the failed component name, lifecycle hook, and error message.
  - Add an ignore filter for benign or noisy rejections: `AbortError` / cancelled fetches, `ResizeObserver loop completed with undelivered notifications`, and `ResizeObserver loop limit exceeded`.
  - Suppress toasts during Vite HMR updates by reusing the existing `state.hmr` flag and the `vite:beforeUpdate` / `vite:afterUpdate` listeners already in `installGlobals`.
  - Add a burst cap across *different* errors, so a cascade cannot flood the toast stack. `notifyError` already dedupes identical title + description (`DEDUPE_WINDOW_MS`, 3000 ms), so this is the only new limiter.
  - Include an action button on unhandled error toasts to inspect the diagnostics log. `window.__kleronDiag.logPath()` returns the path through `DIAG_CHANNELS.LOG_PATH` (handled in `src/main/ipc/diagnosticsHandlers.ts`). The only reveal bridge in `src/preload/index.ts` is `fsReveal` (`fs:reveal`), which is limited to the open workspace, so the action may instead copy the path. Check this when building it.
- Popouts: `installRendererDiagnostics` runs for both `kind: 'app'` and `kind: 'popout'`. Popouts toast too, with the same rate limit.

### Constraints

- The `install.ts` header comment says it deliberately imports nothing from stores or components, because anything it imports joins `main.ts`'s HMR chain. `notifyError.ts` imports only `@shared/errorStrategy`, so importing it is acceptable.
- `notifyError` calls `useToast()`, wrapped in a try/catch that falls back to `console.warn`. Errors thrown before the app is mounted would hit that fallback, so the toast may need to be deferred until mount.

### Out of scope

- Main-process and squad errors.
- The WS34 OS notifications service (`src/main/services/notifications/`).

### Acceptance

- [ ] Unhandled promise rejections and window `error` events trigger a `notifyError` toast displaying the error summary.
- [ ] Vue component errors caught by `app.config.errorHandler` trigger a `notifyError` toast identifying the failing component.
- [ ] Aborted fetch requests and ResizeObserver loop notifications are ignored without generating toasts.
- [ ] Vite HMR updates in development mode do not emit error toasts.
- [ ] Identical repeated errors rely on `notifyError`'s 3-second dedupe, and a burst of different errors is capped.
- [ ] Popout windows toast under the same limits.
- [ ] Unhandled error toasts provide an action to inspect the diagnostics log.
