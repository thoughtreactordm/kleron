---
taskId: 01M3J58XBYGAGMWPFKHZWDVET6
title: 'Audit main-process error handling: swallowed catches and IPC handler failures'
status: in-review
priority: medium
labels:
  - error-handling
  - diagnostics
  - main
workstream: WS26
workstreamId: WS26-8
order: 7
created: '2026-09-27T19:25:35.605Z'
updated: '2026-11-29T23:29:42.328Z'
---
**A once-over of every place the main process catches or discards an error, applying the WS26-7 conventions.** Renderer user actions are covered by WS26-2 and WS26-3, and filesystem IPC contracts by WS26-4. This card covers everything else in `src/main`.

Rules: AGENTS.md → **Architecture Conventions → Diagnostics** (levels, the tag list, repeats, swallowed errors, context IDs).

### Size (grep on `0-28-1/integration`, 2026-11-27, tests excluded)
- About 369 bare `catch {` blocks in `src/main`, across about 155 files (was 293). The renderer count was not re-measured (125 on 2026-09-27, for WS26-2/3).
- About 103 `.catch(() => {})`-style swallows (`{}`, `undefined` or `null` bodies) across `src`, in 58 files, renderer included (was 84).
- About 400 `ipcMain.handle` registrations across 48 files (was 251).
- 3 `console.debug` calls in `src/main`, all language-server chatter (`LanguageServerService.ts`, `lsp/transport.ts`). They stay out of `diagnostics.jsonl` by design.

### Hotspots
- `src/main/familiar/` (squad engine, connectors, upkeep): `RunEngine.ts`, `github.ts`, `linkPreviews.ts`, `squad/squadHooks.ts` and the Discord connector files.
- Squad and Familiar IPC: `src/main/ipc/familiarHandlers.ts` (66 handlers), `src/main/familiar/squad/squadMain.ts` (23) and `squadThreadsMain.ts` (9).
- Space and Hub IPC: `src/main/ipc/projectHandlers.ts` (the space lifecycle), `spaceHandlers.ts` (the registry), `hubDispatchHandlers.ts`, and the `kleron-tools/hub.ts` and `kleron-tools/spaces.ts` tools.
- `src/main/services/notifications/` (`index.ts`, `ntfy.ts`, `os.ts`) and `ipc/notificationHandlers.ts`.
- Other large IPC files: `gitHandlers.ts` (30), `filesystemHandlers.ts` (21), `proseHandlers.ts` (19), `chatDbHandlers.ts` (17).

### What B0 QA showed (re-checked 2026-11-27)
- **Terminal spawn failures: partly fixed.** `TerminalManager.ts:358` logs a `console.error` (which reaches the log) and writes "Failed to open terminal" with the shell, cwd and error into the terminal. The `conpty.node` prebuild lookup is still in `TerminalManager.ts` (~line 116). What's left is that the failure is a prefixed console line, not a recorded tag (see WS26-9).
- **Dubious-ownership flood: fixed.** `TaskWorktreeService.ts:330` now reports an unreadable repo once through `src/main/git/repoHealth.ts`. The line at `:338` is a plain `console.error('[TaskWorktreeService] prune on project open failed:', err)`. Verify no other caller still logs per call.
- **Chat-db FK miss: fixed** (`ChatDatabase.ts:526`, see WS26-6).
- **Delegate model fallback: not re-confirmed.** The Antigravity delegate now runs on `agy acp` (WS40), and the old fallback path is gone. `runners.ts:2121` still returns `model: params.model`, so check whether a delegate run can use a different model than the one it reports. The chat path is already handled: `AcpChatSession.ts:1142` (`recoverStaleModel`) logs `model-unavailable` and warns the user once.

### Work
1. Go through every bare catch and swallow in `src/main`. Keep it (with a comment saying why the failure is expected), log it with context, or rethrow it.
2. IPC handlers: a failure is logged once, with the channel name and a short argument summary, and returns a typed error the renderer can show. Coordinate the return shape with WS26-4.
3. Collapse error floods to one line per cause with a count.
4. Background services (watchers, worktree prune, LSP, delegate runner, stream sessions): failures that change what the user sees must reach the renderer, not only the log.

### Acceptance
- [ ] Every remaining bare catch or swallow in `src/main` has a reason comment.
- [ ] No IPC handler failure goes unlogged or floods the log.
- [ ] The B0 examples above each produce one clear log line, and the user sees a message where one is needed.
