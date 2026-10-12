---
taskId: 01M4PXW59CH6J03K56J4HTNAEJ
title: 'Preview session lifecycle: run tokens, orphaned dev servers, stop/wake races'
status: in-review
priority: high
labels:
  - main
  - preview
  - bug
workstream: WS18
workstreamId: WS18-8
dependsOn:
  - 01M4PXVS7DPQVXJB01EAJBZC4N
effort: high
order: 154
created: '2026-10-12T02:08:11.560Z'
updated: '2026-10-12T15:07:55.494Z'
---
**Agent:** _tbd_ (effort: high) · make start/stop/restart/wake leave exactly one dev server and one view.

**Goal:** No orphaned dev-server processes, no stale callbacks from an earlier run touching the current one, and no state flips caused by races between stop, wake and mount.

### Scope
- **Run token (D8).** `record.runId` increments on every `start()`.
  - PTY `onExit`, `onData`, the URL detector's `onUrl` and the mount callbacks capture the run id and do nothing if it is stale.
  - A run deletes only its own `ptyRegistry` entry (C2: `PreviewSessionManager.ts:346-347`, `:391-429`).
  - Keep the run-token logic in an electron-free seam so it can be unit-tested with a fake pty.
- **`failSession` kills the run's PTY (C1).** Also drop the registry entry and run `cleanupRunning`. Delete the "PTY stays alive for a manual URL" comment (`:431-433`); manual URL is WS18-12.
- **`wake()` (C3, C4).** Dispose the view when mounting fails (`:1208-1211` vs `:1305`). Re-check status and run id after the await before writing `ready` (`:694-698`).
- **Stop during mount (C5).** A mount rejection after `stop()` must not flip the session to `crashed` (`:376-382`).
- **Project switch (C6).** On project close, stop the old project's sessions. Make sure the renderer store's clear isn't undone by retention `session:changed` emits (`previewSessions.ts:271-274`, `:87-117`).
- **Records and duplicates (C7).** Add `remove()` or GC stopped records (`:181`). Make `createAndStart` (`previewSessions.ts:120-131`) and the Kanban start (`KanbanCardPopover.vue:584`) reuse the root's existing session.
- **Crash loop (C8).** Cap `render-process-gone` reloads (for example 3 within 30 s), then mark the session `crashed` (`:1327-1342`).
- **Dead code (C9).** The 500 ms force-detach timers can never fire (`:1433`/`:1479`, `:608-611`): delete them or make them real. Fix the stale comments at `:1041`, `:1090-1093` and `:1316-1318`.
- **Process tree (C10).** Check that `term.kill()` takes down the dev server's children on macOS. If not, kill the process group (POSIX) or use `taskkill /T` (Windows).
- **C11.** Fix the `maxConcurrentPreviews` comment. The cap stays at 1 (spec Q4).

### Verify
- Unit tests: run-token gating with a fake pty, and `failSession` killing the pty.
- kleron-site: restart a crashed session 3×. `pgrep -f nuxt` shows exactly one dev server, and there is no second view.
- Force url-not-detected (for example a command that prints no URL). The dev server is gone afterwards.
- Stop mid-load: status ends `stopped`, not `crashed`.
- Switch project: the old dev server is stopped.
- A page that crashes its renderer on load stops reloading at the cap.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] decision D8, findings C1–C11.

### Lifecycle / sign-off
Depends on WS18-7 (both edit `start`/`wake` in `PreviewSessionManager.ts`). Blocks WS18-10 and WS18-12. Branch `ws18/preview-lifecycle`.
