---
taskId: 01M3J58XBYGAGMWPFKHZWDVET6
title: 'Audit main-process error handling: swallowed catches and IPC handler failures'
status: backlog
priority: medium
labels:
  - error-handling
  - diagnostics
  - main
workstream: WS26
workstreamId: WS26-8
effort: large
order: 125
created: '2026-09-27T19:25:35.605Z'
updated: '2026-09-27T19:25:35.605Z'
---
**A once-over of every place the main process catches or discards an error, applying the WS26-7 conventions.** Renderer user actions are covered by WS26-2 and WS26-3, and filesystem IPC contracts by WS26-4. This card covers everything else in `src/main`.

### Size (grep on `feat/ws25-0-24`, 2026-09-27, tests excluded)
- 293 bare `catch {` blocks in `src/main` (125 more in the renderer, for WS26-2/3).
- 84 `.catch(() => {})`-style swallows across `src`.
- 251 `ipcMain.handle` registrations.
- 3 `console.debug` calls in `src/main`, none of which reach `diagnostics.jsonl`.

### What B0 QA showed
- Terminal spawn failures (`Cannot find module './prebuilds/win32-x64//conpty.node'`) showed up only as a log line. The user saw an empty terminal and no error.
- `[TaskWorktreeService] prune on project open` and `git:status` logged the same dubious-ownership error 311 times in about a second.
- The chat-db FK miss was at `debug` (fixed in WS26-6).
- The Antigravity delegate fell back from `gemini-3.8-high` to `gemini-3.8-flash-high` at `warn`, but the result sent back to the caller still named the model that was asked for.

### Work
1. Go through every bare catch and swallow in `src/main`. Keep it (with a comment saying why the failure is expected), log it with context, or rethrow it.
2. IPC handlers: a failure is logged once, with the channel name and a short argument summary, and returns a typed error the renderer can show. Coordinate the return shape with WS26-4.
3. Collapse error floods to one line per cause with a count.
4. Background services (watchers, worktree prune, LSP, delegate runner, stream sessions): failures that change what the user sees must reach the renderer, not only the log.

### Acceptance
- [ ] Every remaining bare catch or swallow in `src/main` has a reason comment.
- [ ] No IPC handler failure goes unlogged or floods the log.
- [ ] The B0 examples above each produce one clear log line, and the user sees a message where one is needed.
